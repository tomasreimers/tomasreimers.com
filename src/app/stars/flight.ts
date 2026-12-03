'use client';

import { useEffect, useRef, useState } from 'react';

// ---------------------------------------------------------------------------
// Flight controls for the starfield easter egg.
//
// Keyboard: W/A/S/D or the arrow keys. W/Up thrusts, S/Down brakes, A/D or
// Left/Right turn, Shift boosts, Esc lands. Nothing is intercepted until a
// flight key starts a flight, and Up/Down only start one when the page has
// nothing to scroll, so ordinary keyboard scrolling keeps working.
//
// Touch: press and hold anywhere that isn't a link. A finger that moves
// before the hold completes is a scroll, so that's left alone. While holding,
// the ship thrusts and steers toward the finger: left/right of centre turns,
// above/below centre pitches.
//
// After a few idle seconds the flight ends and the view eases back to the
// normal drift.
// ---------------------------------------------------------------------------

export type FlightMode = 'off' | 'flying';

export type Flight = {
  active: boolean;
  thrust: number; // -1 (brake) .. 1
  yaw: number; //    -1 (right) .. 1 (left)
  pitch: number; //  -1 (down) .. 1 (up)
  boost: boolean;
};

const IDLE_LANDING_MS = 4000;
const HOLD_TO_FLY_MS = 350;
const HOLD_SLOP_PX = 10;
const TOUCH_DEADZONE = 0.08;

const KEYS: Record<string, 'up' | 'down' | 'left' | 'right'> = {
  KeyW: 'up',
  ArrowUp: 'up',
  KeyS: 'down',
  ArrowDown: 'down',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
};

function isEditable(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
}

function pageCanScroll() {
  return document.documentElement.scrollHeight > window.innerHeight + 1;
}

function deadzone(v: number) {
  const a = Math.min(Math.abs(v), 1);
  return a < TOUCH_DEADZONE ? 0 : (Math.sign(v) * (a - TOUCH_DEADZONE)) / (1 - TOUCH_DEADZONE);
}

export function useFlightControls(enabled: boolean) {
  const flight = useRef<Flight>({ active: false, thrust: 0, yaw: 0, pitch: 0, boost: false });
  const [mode, setMode] = useState<FlightMode>('off');

  useEffect(() => {
    if (!enabled) return;

    const f = flight.current;
    const held = { up: false, down: false, left: false, right: false };
    // The finger steering the ship, and one still deciding between a hold
    // and a scroll.
    let touch: { id: number; x: number; y: number } | null = null;
    let pending: { id: number; x: number; y: number } | null = null;
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    let lastInput = 0;

    const syncKeys = () => {
      f.thrust = (held.up ? 1 : 0) - (held.down ? 1 : 0);
      f.yaw = (held.left ? 1 : 0) - (held.right ? 1 : 0);
      f.pitch = 0;
    };

    const syncTouch = (x: number, y: number) => {
      f.thrust = 1;
      f.yaw = -deadzone((x - window.innerWidth / 2) / (window.innerWidth / 2));
      f.pitch = -deadzone((y - window.innerHeight / 2) / (window.innerHeight / 2));
    };

    const takeOff = () => {
      if (f.active) return;
      f.active = true;
      document.documentElement.dataset.flying = '';
      window.getSelection()?.removeAllRanges();
      setMode('flying');
    };

    const land = () => {
      if (!f.active) return;
      Object.assign(f, { active: false, thrust: 0, yaw: 0, pitch: 0, boost: false });
      Object.assign(held, { up: false, down: false, left: false, right: false });
      touch = null;
      delete document.documentElement.dataset.flying;
      setMode('off');
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isEditable(event.target)) return;
      if (event.code === 'Escape') {
        land();
        return;
      }
      if (event.key === 'Shift') {
        f.boost = true;
        return;
      }
      const dir = KEYS[event.code];
      if (!dir) return;
      if (!f.active) {
        // Up/Down still scroll the page whenever there's something to scroll.
        const isVertical = event.code === 'ArrowUp' || event.code === 'ArrowDown';
        if (isVertical && pageCanScroll()) return;
        takeOff();
      }
      event.preventDefault();
      held[dir] = true;
      lastInput = performance.now();
      syncKeys();
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Shift') f.boost = false;
      const dir = KEYS[event.code];
      if (!dir) return;
      held[dir] = false;
      lastInput = performance.now();
      if (!touch) syncKeys();
    };

    const onBlur = () => {
      Object.assign(held, { up: false, down: false, left: false, right: false });
      f.boost = false;
      touch = null;
      syncKeys();
    };

    const cancelHold = () => {
      clearTimeout(holdTimer);
      holdTimer = undefined;
    };

    const onTouchStart = (event: TouchEvent) => {
      cancelHold();
      if (event.touches.length !== 1) {
        touch = null;
        return;
      }
      const t = event.touches[0];
      // Leave links alone: a long press there should still open the link menu.
      if (event.target instanceof Element && event.target.closest('a, button')) return;
      if (f.active) {
        // Already airborne: grab the controls straight away.
        touch = { id: t.identifier, x: t.clientX, y: t.clientY };
        lastInput = performance.now();
        syncTouch(t.clientX, t.clientY);
        return;
      }
      const start = { id: t.identifier, x: t.clientX, y: t.clientY };
      holdTimer = setTimeout(() => {
        holdTimer = undefined;
        touch = start;
        takeOff();
        lastInput = performance.now();
        syncTouch(start.x, start.y);
        navigator.vibrate?.(8);
      }, HOLD_TO_FLY_MS);
      touch = null;
      pending = start;
    };

    const onTouchMove = (event: TouchEvent) => {
      const t = Array.from(event.changedTouches).find(
        (c) => c.identifier === (touch ?? pending)?.id,
      );
      if (!t) return;
      if (holdTimer && pending) {
        // Moved before the hold finished: that's a scroll.
        if (Math.hypot(t.clientX - pending.x, t.clientY - pending.y) > HOLD_SLOP_PX) cancelHold();
        else pending = { id: t.identifier, x: t.clientX, y: t.clientY };
        return;
      }
      if (touch && f.active) {
        event.preventDefault();
        touch = { id: t.identifier, x: t.clientX, y: t.clientY };
        lastInput = performance.now();
        syncTouch(t.clientX, t.clientY);
      }
    };

    const onTouchEnd = (event: TouchEvent) => {
      cancelHold();
      pending = null;
      if (touch && Array.from(event.changedTouches).some((c) => c.identifier === touch?.id)) {
        touch = null;
        lastInput = performance.now();
        f.thrust = 0;
        f.yaw = 0;
        f.pitch = 0;
      }
    };

    // Long presses would otherwise pop the browser's context menu mid-flight.
    const onContextMenu = (event: Event) => {
      if (f.active || holdTimer) event.preventDefault();
    };

    const idleCheck = setInterval(() => {
      const anyKey = held.up || held.down || held.left || held.right;
      if (f.active && !anyKey && !touch && performance.now() - lastInput > IDLE_LANDING_MS) land();
    }, 250);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd);
    window.addEventListener('touchcancel', onTouchEnd);
    window.addEventListener('contextmenu', onContextMenu);
    return () => {
      land();
      cancelHold();
      clearInterval(idleCheck);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('contextmenu', onContextMenu);
    };
  }, [enabled]);

  return { flight, mode };
}
