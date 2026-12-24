import React from 'react';
import { Play } from 'lucide-react';
import type { VideoGuidePlacement } from '../utils/videoGuides';
import { openVideoGuide, useVideoGuides } from '../utils/videoGuidesClient';

interface VideoGuideChipProps {
  placement: VideoGuidePlacement;
  label?: string;
  className?: string;
}

/**
 * Contextual [▶ Guide] button placed beside specific operations/pages.
 * Strictly renders NOTHING (null) when no enabled video matches this placement.
 */
export const VideoGuideChip: React.FC<VideoGuideChipProps> = ({
  placement,
  label,
  className = '',
}) => {
  const { getForPlacement } = useVideoGuides();
  const matching = getForPlacement(placement);

  if (matching.length === 0) return null;

  const first = matching[0];
  const displayLabel =
    label ??
    (matching.length > 1
      ? `Guides (${matching.length})`
      : first.shortTitle || 'Guide');

  return (
    <button
      type="button"
      data-testid={`video-guide-chip-${placement}`}
      onClick={() => openVideoGuide(first, matching)}
      title={`Watch guide: ${first.title}`}
      className={`inline-flex items-center gap-1.5 rounded-lg border border-[#8B5CF6]/40 bg-[#8B5CF6]/15 hover:bg-[#8B5CF6]/25 px-2.5 py-1 text-[11px] font-semibold text-[#C4B5FD] hover:text-white transition cursor-pointer shrink-0 ${className}`}
    >
      <Play className="w-3 h-3 fill-current shrink-0" aria-hidden="true" />
      <span className="whitespace-nowrap">{displayLabel}</span>
    </button>
  );
};
