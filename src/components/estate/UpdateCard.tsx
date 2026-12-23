


import type { JSX } from 'react';
import {
  checkWord, installLine, installMeasured, stageLine, stageTone, staleLine, type ComingUpdate, type ItemCheck,
} from '../../lib/nextUpdate';
import css from './UpdateCard.module.css';

/** The tone a check's mark and word wear. */
function checkTone(check: ItemCheck): 'waiting' | 'passed' | 'failed' | 'unknown' {
  return check === 'not_checkable' ? 'unknown' : check;
}

export function UpdateCard({ coming, now }: { coming: ComingUpdate; now: number }): JSX.Element {
  const { update } = coming;
  return (
    <div className={css.card} data-update-card={update.stage}>
      <div className={css.status}>
        <p className={css.stage}>
          <span className={css.stageDot} data-tone={stageTone(update.stage)} aria-hidden="true" />
          <span className={css.stageWords} data-update-stage-line="">{stageLine(update)}</span>
        </p>
        {coming.stale && <p className={css.stale} data-update-stale="">{staleLine(coming.observedAt, now)}</p>}
      </div>
      <table className={css.items} data-update-items="">
        <thead>
          <tr>
            <th scope="col" className={css.head}>In this update</th>
            <th scope="col" className={`${css.head} ${css.headCheck}`}>Hub check</th>
          </tr>
        </thead>
        <tbody>
          {update.items.map((item, at) => (
            <tr key={at} className={css.item} data-update-item={item.check}>
              <td className={css.words} data-update-words="">{item.words}</td>
              <td className={css.check} data-tone={checkTone(item.check)} data-update-check={item.check}>
                <span className={css.checkMark} aria-hidden="true" />
                <span className={css.checkWord}>{checkWord(item.check)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The sheet's foot: when the update installs, or why there is no time yet. */
export function UpdateFoot({ coming, now, zone }: { coming: ComingUpdate; now: number; zone: string }): JSX.Element {
  const measured = installMeasured(coming.update, now);
  return (
    <p className={css.install} data-update-install={measured ? 'measured' : 'none'}>
      {installLine(coming.update, now, zone)}
    </p>
  );
}
