#!/usr/bin/env python3
"""Bounded file previews. Requests arrive on stdin; paths never become programs."""
import base64
from contextlib import contextmanager
import fcntl
import hashlib
import json
import os
from pathlib import Path
import platform
import signal
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import time
import zlib

MAX_SIZE = 480
MAX_BYTES = 512 * 1024
MAX_PIXELS = 40_000_000
CACHE_BYTES = 128 * 1024 * 1024
MODULE_CACHE_BYTES = 256 * 1024 * 1024
VERSION = 'dmux-thumbnail-v1.3'
COMPILE_SECONDS = 360
FAILURE_SECONDS = 3600
IMAGE = {'.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.heic', '.avif'}
VIDEO = {'.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi'}

# The compiled route uses page/frame content. Built-in tools are the fallback.
MAC_RENDERER = r'''
import AppKit
import PDFKit
import AVFoundation
import ImageIO
let args = CommandLine.arguments
let url = URL(fileURLWithPath: args[1])
let output = URL(fileURLWithPath: args[2])
let size = Int(args[3])!
let kind = args[4]
func fail() -> Never { exit(1) }
var picture: CGImage?
if kind == "image" {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
          let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let w = props[kCGImagePropertyPixelWidth] as? Int,
          let h = props[kCGImagePropertyPixelHeight] as? Int,
          w > 0, h > 0, Double(w) * Double(h) <= 40000000 else { fail() }
    picture = CGImageSourceCreateThumbnailAtIndex(source, 0, [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: size
    ] as CFDictionary)
} else if kind == "pdf" {
    guard let page = PDFDocument(url: url)?.page(at: 0) else { fail() }
    let bounds = page.bounds(for: .mediaBox)
    guard bounds.width > 0, bounds.height > 0 else { fail() }
    let scale = CGFloat(size) / max(bounds.width, bounds.height)
    let thumb = page.thumbnail(of: NSSize(width: bounds.width * scale, height: bounds.height * scale), for: .mediaBox)
    picture = thumb.cgImage(forProposedRect: nil, context: nil, hints: nil)
} else {
    let asset = AVURLAsset(url: url)
    let duration = CMTimeGetSeconds(asset.duration)
    guard duration.isFinite, duration > 0 else { fail() }
    guard let track = asset.tracks(withMediaType: .video).first else { fail() }
    let dimensions = track.naturalSize
    guard dimensions.width > 0, dimensions.height > 0,
          dimensions.width * dimensions.height <= 40000000 else { fail() }
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: size, height: size)
    generator.requestedTimeToleranceBefore = .zero
    generator.requestedTimeToleranceAfter = .zero
    let seconds = min(0.5, duration / 2)
    picture = try? generator.copyCGImage(at: CMTime(seconds: seconds, preferredTimescale: 600), actualTime: nil)
    if picture == nil {
        picture = try? generator.copyCGImage(at: .zero, actualTime: nil)
    }
}
guard let image = picture else { fail() }
// Normalize every renderer to an RGBA bitmap with the same longest edge cap.
var target = size
while true {
    let scale = min(1, Double(target) / Double(max(image.width, image.height)))
    let w = max(1, Int(Double(image.width) * scale))
    let h = max(1, Int(Double(image.height) * scale))
    guard let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8,
        bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { fail() }
    context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
    guard let normalized = context.makeImage(),
          let dest = CGImageDestinationCreateWithURL(output as CFURL, "public.png" as CFString, 1, nil) else { fail() }
    CGImageDestinationAddImage(dest, normalized, nil)
    if !CGImageDestinationFinalize(dest) { fail() }
    let bytes = (try? output.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? Int.max
    if bytes <= 512 * 1024 { break }
    if target <= 64 { fail() }
    target = max(64, target * 3 / 4)
}
'''

class Refusal(Exception):
    pass


def digest(data):
    return hashlib.sha256(data).hexdigest()


def png_info(data, size):
    if len(data) > MAX_BYTES or data[:8] != b'\x89PNG\r\n\x1a\n':
        raise Refusal('Invalid thumbnail')
    offset, compressed, dimensions, ended = 8, bytearray(), None, False
    while offset + 12 <= len(data):
        length = struct.unpack('>I', data[offset:offset + 4])[0]
        kind = data[offset + 4:offset + 8]
        body = data[offset + 8:offset + 8 + length]
        end = offset + 12 + length
        if end > len(data) or zlib.crc32(kind + body) != struct.unpack('>I', data[end - 4:end])[0]:
            raise Refusal('Invalid thumbnail')
        if kind == b'IHDR':
            if dimensions is not None or length != 13:
                raise Refusal('Invalid thumbnail')
            w, h, depth, color, compression, filtering, interlace = struct.unpack('>IIBBBBB', body)
            if not (0 < w <= size and 0 < h <= size and depth == 8 and color in (2, 6) and compression == filtering == interlace == 0):
                raise Refusal('Invalid thumbnail dimensions')
            dimensions = (w, h, 3 if color == 2 else 4)
        if kind == b'IDAT':
            compressed.extend(body)
        if kind == b'IEND':
            ended = end == len(data)
            break
        offset = end
    if not dimensions or not ended:
        raise Refusal('Incomplete thumbnail')
    w, h, channels = dimensions
    decoder = zlib.decompressobj()
    raw = decoder.decompress(compressed, (w * channels + 1) * h + 1)
    if not decoder.eof or decoder.unused_data or len(raw) != (w * channels + 1) * h:
        raise Refusal('Invalid thumbnail pixels')
    return w, h


def stop_process_tree(child):
    # Swift's driver puts frontend/linker children in separate process groups.
    # Freeze the parent before collecting descendants so it cannot spawn more.
    stopped = {child.pid}
    if platform.system() == 'Darwin' and child.poll() is None:
        try:
            os.kill(child.pid, signal.SIGSTOP)
            while True:
                rows = subprocess.check_output(['/bin/ps', '-axo', 'pid=,ppid='], timeout=2).splitlines()
                children = {int(pid): int(parent) for pid, parent in (row.split() for row in rows)}
                found = {pid for pid, parent in children.items() if parent in stopped} - stopped
                if not found:
                    break
                for pid in found:
                    try:
                        os.kill(pid, signal.SIGSTOP)
                    except ProcessLookupError:
                        pass
                stopped.update(found)
        except (OSError, ValueError, subprocess.SubprocessError):
            pass
        finally:
            for pid in stopped - {child.pid}:
                try:
                    os.kill(pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
    try:
        os.killpg(child.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    child.wait()


def run(args, deadline, *, env=None):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise Refusal('Preview timed out')
    # Output files are checked separately. No unbounded pipe or diagnostic text.
    with tempfile.TemporaryFile(dir=env.get('TMPDIR') if env else None) as stdout:
        try:
            child = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=stdout, stderr=subprocess.DEVNULL, start_new_session=True, env=env)
        except FileNotFoundError:
            raise Refusal('Renderer unavailable') from None
        try:
            code = child.wait(timeout=remaining)
        finally:
            stop_process_tree(child)
        if code:
            raise Refusal('Renderer could not read this file')
        stdout.seek(0)
        return stdout.read(4096)


class Preparing(Exception):
    """Another request owns the compile lock; keep the tile loading."""


@contextmanager
def local_render_slot(cache, local):
    if not local:
        yield
        return
    cache.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (cache / 'render.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Preparing() from None
        yield


def mac_renderer_paths(cache):
    binary = cache / 'bin' / ('renderer-' + VERSION + '-' + digest(MAC_RENDERER.encode()))
    return binary, binary.parent / (binary.name + '.failed.json')


def atomic_json(path, value):
    with tempfile.NamedTemporaryFile(mode='w', dir=path.parent, delete=False) as handle:
        temp = Path(handle.name)
        json.dump(value, handle)
    try:
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def ensure_mac_renderer(cache, session):
    binary, failure = mac_renderer_paths(cache)
    binary.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    if binary.is_file() and not binary.is_symlink() and os.access(binary, os.X_OK):
        return binary
    # A single lock covers every version so upgrades cannot compile in parallel.
    with (binary.parent / 'compile.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Preparing() from None
        if binary.is_file() and not binary.is_symlink() and os.access(binary, os.X_OK):
            return binary
        try:
            remembered = json.loads(failure.read_text())
        except (OSError, ValueError):
            remembered = {}
        recent = time.time() - remembered.get('time', 0) < FAILURE_SECONDS
        sessions = remembered.get('sessions', []) if recent else []
        if recent and session in sessions:
            return None
        deadline = time.monotonic() + COMPILE_SECONDS
        try:
            # Probe the compiler without interpreting Swift or invoking a shell.
            run(['/usr/bin/xcrun', '--find', 'swiftc'], deadline)
            with tempfile.TemporaryDirectory(prefix='compile-', dir=binary.parent) as directory:
                work = Path(directory)
                source = work / 'renderer.swift'; source.write_text(MAC_RENDERER)
                output = work / 'renderer'
                # Retain completed SDK modules across a timed-out compile.
                # The compiler validates its own toolchain-specific module keys.
                modules = binary.parent / 'modules'
                modules.mkdir(exist_ok=True)
                args = ['/usr/bin/xcrun', 'swiftc', '-O', '-j', '1', '-module-cache-path',
                        str(modules), str(source), '-o', str(output)]
                if shutil.which('nice'):
                    args = [shutil.which('nice'), '-n', '15', *args]
                if shutil.which('taskpolicy'):
                    args = [shutil.which('taskpolicy'), '-b', *args]
                run(args, deadline, env={**os.environ, 'TMPDIR': str(work)})
                if not output.is_file() or output.stat().st_size == 0:
                    raise Refusal('Compiler produced no renderer')
                output.chmod(0o700)
                output.replace(binary)
            failure.unlink(missing_ok=True)
            return binary
        except (OSError, Refusal, TimeoutError, subprocess.TimeoutExpired):
            # Keep previous app sessions so two running apps cannot alternate
            # failures and cause repeated compiles on a shared source host.
            atomic_json(failure, {'time': time.time(), 'sessions': [*sessions, session]})
            return None
        finally:
            # Separate from the raster budget; never prune while compiling.
            modules = binary.parent / 'modules'
            entries = [(p.stat().st_mtime, p.stat().st_size, p) for p in modules.rglob('*') if p.is_file() and not p.is_symlink()]
            total = sum(length for _, length, _ in entries)
            for _, length, path in sorted(entries):
                if total <= MODULE_CACHE_BYTES:
                    break
                path.unlink(missing_ok=True)
                total -= length


def mac_fallback(path, kind, size, work, deadline):
    source = path
    if kind != 'image':
        quicklook = work / 'quicklook'; quicklook.mkdir()
        run(['/usr/bin/qlmanage', '-t', '-s', str(size), '-o', str(quicklook), str(path)], deadline)
        outputs = [item for item in quicklook.iterdir() if item.suffix.lower() == '.png' and item.is_file() and not item.is_symlink()]
        if len(outputs) != 1:
            raise Refusal('Quick Look produced no preview')
        source = outputs[0]
    info = run(['/usr/bin/sips', '-g', 'pixelWidth', '-g', 'pixelHeight', str(source)], deadline).decode(errors='replace')
    dimensions = {}
    for line in info.splitlines():
        field, _, value = line.strip().partition(':')
        if field in ('pixelWidth', 'pixelHeight'):
            dimensions[field] = int(value.strip())
    if dimensions.get('pixelWidth', 0) <= 0 or dimensions.get('pixelHeight', 0) <= 0 or dimensions['pixelWidth'] * dimensions['pixelHeight'] > MAX_PIXELS:
        raise Refusal('Image too large')
    output = work / 'preview.png'
    target = size
    while True:
        run(['/usr/bin/sips', '-s', 'format', 'png', '-Z', str(target), str(source), '--out', str(output)], deadline)
        if output.stat().st_size <= MAX_BYTES:
            return output
        if target <= 64:
            raise Refusal('Thumbnail output too large')
        target = max(64, target * 3 // 4)


def render(path, kind, size, work, deadline, mac_binary=None):
    output = work / 'preview.png'
    if platform.system() == 'Darwin':
        if mac_binary is None:
            return mac_fallback(path, kind, size, work, deadline)
        run([str(mac_binary), str(path), str(output), str(size), kind], deadline)
        return output
    from PIL import Image, ImageOps
    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    if kind == 'pdf':
        run(['pdftoppm', '-f', '1', '-l', '1', '-singlefile', '-scale-to', str(size),
             '-png', str(path), str(work / 'page')], deadline)
        source = work / 'page.png'
    elif kind == 'video':
        metadata = json.loads(run(['ffprobe', '-v', 'error', '-protocol_whitelist', 'file,pipe', '-show_entries',
            'format=duration:stream=width,height', '-of', 'json', str(path)], deadline))
        duration = float(metadata['format']['duration'])
        if not 0 < duration < 1e9 or any(s.get('width', 0) * s.get('height', 0) > MAX_PIXELS for s in metadata.get('streams', [])):
            raise Refusal('Video dimensions or duration unsupported')
        source = work / 'frame.png'
        for position in [min(0.5, duration / 2), 0]:
            try:
                run(['ffmpeg', '-v', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe',
                     '-threads', '1', '-ss', str(position), '-i', str(path), '-frames:v', '1',
                     '-vf', f'scale={size}:{size}:force_original_aspect_ratio=decrease',
                     '-threads', '1', '-y', str(source)], deadline)
            except Refusal:
                if position == 0:
                    raise
                continue
            if source.exists() and source.stat().st_size:
                break
    else:
        source = path
    with Image.open(source) as original:
        if original.width * original.height > MAX_PIXELS:
            raise Refusal('Image too large')
        original.seek(0)
        oriented = ImageOps.exif_transpose(original)
        oriented.thumbnail((size, size))
        normalized = oriented.convert('RGBA')
        while True:
            normalized.save(output, 'PNG')
            if output.stat().st_size <= MAX_BYTES:
                break
            edge = max(1, max(normalized.size) * 3 // 4)
            normalized.thumbnail((edge, edge))
    return output


def revision_for(path, info, request, size, renderer='default'):
    identity = [VERSION, renderer, request.get('host', 'local'), str(path), info.st_mtime_ns,
                info.st_ctime_ns, info.st_size, info.st_dev, info.st_ino, size, request.get('knownRevision')]
    return digest(json.dumps(identity, separators=(',', ':')).encode())


def prune(cache):
    entries = []
    for path in cache.iterdir():
        if path.suffix == '.png' and len(path.stem) == 64 and not path.is_symlink():
            info = path.stat(); entries.append((info.st_mtime_ns, info.st_size, path))
        elif path.name.startswith('work-') and path.is_dir() and not path.is_symlink():
            if time.time() - path.stat().st_mtime > 120:
                import shutil
                shutil.rmtree(path)
    total = sum(item[1] for item in entries)
    for _, length, path in sorted(entries):
        if total <= CACHE_BYTES:
            break
        path.unlink(missing_ok=True); total -= length


def thumbnail(request, cache=None, roots=None):
    try:
        size = request.get('size', MAX_SIZE)
        if type(size) is not int or not 1 <= size <= MAX_SIZE:
            raise Refusal('Invalid preview size')
        size = max(64, size)
        name = request['path']
        if not isinstance(name, str) or len(name) > 4096 or not name.startswith('/') or '\0' in name:
            raise Refusal('Invalid file path')
        path = Path(name).resolve(strict=True)
        roots = roots or [Path.home(), Path(tempfile.gettempdir()), Path('/tmp'), Path('/Volumes')]
        if not any(path.is_relative_to(root.resolve()) for root in roots if root.exists()):
            raise Refusal('File outside readable roots')
        info = path.stat()
        if stat.S_ISDIR(info.st_mode):
            return {'kind': 'unsupported', 'reason': 'directory'}
        if not stat.S_ISREG(info.st_mode):
            return {'kind': 'unsupported', 'reason': 'not a regular file'}
        ext = path.suffix.lower()
        kind = 'image' if ext in IMAGE else 'video' if ext in VIDEO else 'pdf' if ext == '.pdf' else None
        if kind is None:
            return {'kind': 'unsupported', 'reason': 'format'}
        cache = cache or Path.home() / '.cache/dmux/thumbnails/v1'
        cache.mkdir(parents=True, exist_ok=True, mode=0o700)
        mac = platform.system() == 'Darwin'
        deadline = None if mac else time.monotonic() + 10
        mac_binary = None
        if mac:
            with local_render_slot(cache, request.get('host') == 'local'):
                mac_binary = ensure_mac_renderer(cache, str(request.get('session', 'standalone')))
            deadline = time.monotonic() + 10
            if signal.getsignal(signal.SIGALRM) is alarm_timeout:
                signal.alarm(11)
        renderer = (mac_binary.name if mac_binary else 'fallback') if mac else 'linux'
        for attempt in range(2):
            info = path.stat()
            if not stat.S_ISREG(info.st_mode):
                raise Refusal('Source changed')
            revision = revision_for(path, info, request, size, renderer)
            cached = cache / (revision + '.png')
            data = None
            if not request.get('force') and cached.is_file() and not cached.is_symlink():
                try:
                    with cached.open('rb') as handle:
                        data = handle.read(MAX_BYTES + 1)
                    png_info(data, size)
                except (OSError, Refusal):
                    data = None
            if data is None:
                with local_render_slot(cache, mac and request.get('host') == 'local'):
                    with tempfile.TemporaryDirectory(prefix='work-', dir=cache) as directory:
                        work = Path(directory)
                        output = render(path, kind, size, work, deadline, mac_binary)
                        with output.open('rb') as handle:
                            data = handle.read(MAX_BYTES + 1)
                        png_info(data, size)
                        if revision_for(path, path.stat(), request, size, renderer) != revision:
                            continue
                        output.replace(cached)
            if revision_for(path, path.stat(), request, size, renderer) != revision:
                continue
            width, height = png_info(data, size)
            cached.touch(); prune(cache)
            return {'kind': 'ready', 'base64': base64.b64encode(data).decode(), 'mime': 'image/png',
                    'width': width, 'height': height, 'revision': revision, 'hash': digest(data)}
        raise Refusal('Source changed during preview')
    except Preparing:
        return {'kind': 'preparing'}
    except FileNotFoundError as error:
        reason = 'Renderer unavailable' if error.filename and not str(error.filename).startswith('/') else 'File unavailable'
    except (ImportError, ModuleNotFoundError):
        reason = 'Renderer unavailable'
    except (TimeoutError, subprocess.TimeoutExpired):
        reason = 'Preview timed out'
    except Refusal as error:
        reason = str(error)
    except Exception:
        reason = 'Preview could not be generated'
    return {'kind': 'failed', 'reason': reason, 'retryable': reason in ('Preview timed out', 'File unavailable')}


def alarm_timeout(*_):
    raise TimeoutError()


def main():
    if platform.system() == 'Linux':
        import resource
        resource.setrlimit(resource.RLIMIT_AS, (768 * 1024 * 1024, 768 * 1024 * 1024))
        resource.setrlimit(resource.RLIMIT_FSIZE, (8 * 1024 * 1024, 8 * 1024 * 1024))
        resource.setrlimit(resource.RLIMIT_CPU, (10, 11))
    signal.signal(signal.SIGALRM, alarm_timeout)
    signal.alarm(COMPILE_SECONDS + 15 if platform.system() == 'Darwin' else 11)
    try:
        request = json.loads(sys.stdin.buffer.readline(16385))
        if len(json.dumps(request)) > 16384:
            raise ValueError()
        cache = Path(request.pop('cache')) if 'cache' in request else None
        reply = thumbnail(request, cache)
    except Exception:
        reply = {'kind': 'failed', 'reason': 'Invalid preview request', 'retryable': False}
    print(json.dumps(reply, separators=(',', ':')))

if __name__ == '__main__':
    main()
