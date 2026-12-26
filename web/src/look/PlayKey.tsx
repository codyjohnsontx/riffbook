type PlayKeyProps = {
  /** While true the key shows two bars and a press pauses; otherwise a triangle, and a press plays. */
  playing: boolean;
  disabled?: boolean;
  onClick: () => void;
};

/**
 * The round key that starts and stops playing. It shows what a press will do,
 * and that word (Play or Pause) is its name for a screen reader. Its sign is
 * lit while playing.
 */
export function PlayKey({ playing, disabled, onClick }: PlayKeyProps) {
  return (
    <button
      type="button"
      className={playing ? 'play-key playing' : 'play-key'}
      aria-label={playing ? 'Pause' : 'Play'}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="play-key-cap">
        <svg viewBox="0 0 18 18" aria-hidden="true">
          <path d={playing ? 'M3 1h4v16H3zM11 1h4v16h-4z' : 'M4.5 1l12 8-12 8z'} />
        </svg>
      </span>
    </button>
  );
}
