import type { Evidence } from '../../types.ts';
import { Review, type ReviewProps } from '../review/Review.tsx';
import { EvidenceViewer } from './EvidenceViewer.tsx';

// The review of the whole hand-in on the desk, opened from the evidence (components/review): it
// leaves the way it came. What the page has it takes: the files, the one to start on, the decision
// and the note.
export function DeskReader(props: Omit<ReviewProps, 'renderFile'>) {
  return <Review {...props} renderFile={renderFile} />;
}

const renderFile = (file: Evidence) => <EvidenceViewer evidence={file} />;
