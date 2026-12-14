import { EventChip } from '../events/EventChip';
import { JobChip } from '../jobs/JobChip';
import { MilestoneToast } from './MilestoneToast';
import { NoticeChip } from './NoticeChip';
import { PageCard } from './PageCard';
import { PickupChip } from './PickupChip';
import '../features.css';

/** One column for feature notices (poem pages, milestones, pickups, street events, side jobs), so they stack, not overlap. */
export function FeatureToasts({ hidden }: { hidden: boolean }) {
  // Stays mounted (only hidden) in photo mode, so a notice's timer runs out instead of replaying afterwards.
  return (
    <div className="feat-toasts" hidden={hidden}>
      <PageCard />
      <MilestoneToast />
      <PickupChip />
      <EventChip />
      <JobChip />
      <NoticeChip />
    </div>
  );
}
