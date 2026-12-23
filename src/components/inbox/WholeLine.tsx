

import type { HTMLAttributes } from 'react';

type Props = Omit<HTMLAttributes<HTMLSpanElement>, 'children'> & {
  text: string;
  /** The superseded mark: the line is struck through, and `<s>` carries this id. */
  struck?: string;
  /** Data hooks the row's tests and keys read, passed through to the span. */
  [data: `data-${string}`]: string | undefined;
};

export default function WholeLine({ text, struck, ...span }: Props) {
  return (
    <span {...span}>
      {struck !== undefined ? <s data-answer-superseded={struck}>{text}</s> : text}
    </span>
  );
}
