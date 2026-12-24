import { useId } from 'react';
import type { CSSProperties } from 'react';
import './knob.css';

type KnobProps = {
  /** Shown under the dial, and the slider's name for screen readers. */
  name: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  /** Words for the value when a number alone says too little, such as "Heart". */
  valueText?: string;
};

// The dial turns from 7 o'clock at the lowest value to 5 o'clock at the highest.
const TURN_FROM = -135;
const TURN_TO = 135;
const MARKS = 11;

const scale = Array.from({ length: MARKS }, (_, i) => {
  const angle = ((TURN_FROM + ((TURN_TO - TURN_FROM) * i) / (MARKS - 1) - 90) * Math.PI) / 180;
  const heavy = i % 5 === 0;
  const outer = heavy ? 50 : 47.5;
  return (
    <line
      key={i}
      x1={50 + Math.cos(angle) * 43}
      y1={50 + Math.sin(angle) * 43}
      x2={50 + Math.cos(angle) * outer}
      y2={50 + Math.sin(angle) * outer}
      strokeWidth={heavy ? 2.8 : 1.6}
    />
  );
});

/**
 * A knob. Under the drawn dial is a real range input, so it can be dragged,
 * moved with the arrow keys, and read out by name and value. The window
 * beside it shows the value.
 */
export function Knob({ name, value, min, max, step = 1, onChange, valueText }: KnobProps) {
  const id = useId();
  const turned = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;
  const dial = { '--deg': `${TURN_FROM + turned * (TURN_TO - TURN_FROM)}deg` } as CSSProperties;

  return (
    <div className="knob-control">
      <div className="knob-body">
        <div className="knob" style={dial}>
          <svg viewBox="0 0 100 100" aria-hidden="true">
            {scale}
          </svg>
          <span className="knob-cap">
            <span className="knob-turn" />
          </span>
          <input
            id={id}
            type="range"
            min={min}
            max={max}
            step={step}
            value={value}
            aria-valuetext={valueText}
            onChange={(event) => onChange(Number(event.target.value))}
          />
        </div>
        {/* Hidden from screen readers: the slider already says its value. */}
        <output className={valueText ? 'readout readout-word' : 'readout'} htmlFor={id} aria-hidden="true">
          {valueText ?? value}
        </output>
      </div>
      <label htmlFor={id}>{name}</label>
    </div>
  );
}
