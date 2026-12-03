'use client';

import { useEffect, useRef, useState } from 'react';
import type { FlightMode } from './flight';
import s from './FlightHint.module.scss';

const TEASE_DELAY_MS = 6000;
const TEASE_SHOWN_MS = 5000;
const CONTROLS_SHOWN_MS = 5000;
const SEEN_KEY = 'flight-hint-seen';

function readSeen() {
  try {
    return sessionStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function markSeen() {
  try {
    sessionStorage.setItem(SEEN_KEY, '1');
  } catch {
    // Storage blocked: the hint just shows again next visit.
  }
}

/**
 * A faint line at the bottom of the screen. Once per session it teases the
 * easter egg a few seconds after load; when a flight starts it shows the
 * controls; both fade away on their own.
 */
export default function FlightHint({ mode }: { mode: FlightMode }) {
  const [isTouch, setIsTouch] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    setIsTouch(window.matchMedia('(hover: none) and (pointer: coarse)').matches);
  }, []);

  // The once-per-session tease.
  useEffect(() => {
    if (readSeen()) return;
    const show = setTimeout(() => {
      // Already flying: no need to tease.
      if (modeRef.current === 'flying' || readSeen()) return;
      markSeen();
      setText(isTouch ? 'Press and hold to fly' : 'Press W A S D to fly');
      setVisible(true);
    }, TEASE_DELAY_MS);
    const hide = setTimeout(() => {
      if (modeRef.current !== 'flying') setVisible(false);
    }, TEASE_DELAY_MS + TEASE_SHOWN_MS);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, [isTouch]);

  // Controls, shown as each flight starts.
  useEffect(() => {
    if (mode !== 'flying') {
      setVisible(false);
      return;
    }
    markSeen();
    setText(
      isTouch
        ? 'Hold to thrust · Steer toward your finger'
        : 'W / S thrust · A / D steer · Shift boost · Esc land',
    );
    setVisible(true);
    const hide = setTimeout(() => setVisible(false), CONTROLS_SHOWN_MS);
    return () => clearTimeout(hide);
  }, [mode, isTouch]);

  return (
    <div className={s.hint} data-visible={visible || undefined} aria-hidden="true">
      {text}
    </div>
  );
}
