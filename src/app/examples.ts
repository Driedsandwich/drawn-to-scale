import ocrZero from '../../samples/00-ocr-zero-baseline.png?inline';
import ocrTruncated from '../../samples/07-ocr-truncated.png?inline';
import ocrHorizontal from '../../samples/08-ocr-horizontal.png?inline';
import horizontalCut from '../../samples/09-horizontal-cut-axis.png?inline';
import dark from '../../samples/10-dark-background.png?inline';
import unreadable from '../../samples/05-horizontal-truncated.png?inline';
import line from '../../samples/06-marked-line.png?inline';
import type { Example } from './state.ts';

// The last two show what happens when the page has no automatic answer, and their names say so.
export const examples: readonly Example[] = [
  { id: 'ocr-truncated', name: 'Truncated bars', image: ocrTruncated },
  { id: 'horizontal-truncated', name: 'Truncated horizontal bars', image: horizontalCut },
  { id: 'ocr-zero', name: 'Zero-based bars', image: ocrZero },
  { id: 'ocr-horizontal', name: 'Horizontal bars with decimal labels', image: ocrHorizontal },
  { id: 'dark', name: 'Dark background', image: dark },
  { id: 'unreadable', name: 'Lettering it cannot read', image: unreadable },
  { id: 'line', name: 'Line chart, typed in by hand', image: line },
];
