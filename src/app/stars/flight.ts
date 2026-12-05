'use client';

import { useEffect, useRef } from 'react';
import { asciiSweep } from './asciiSweep';

// ---------------------------------------------------------------------------
// Flight controls for the starfield easter egg.
//
// Keyboard: WASD and the arrow keys do the same thing: W/Up climb, S/Down
// dive, A/D or Left/Right turn, Esc lands. You always cruise forward. Any of these
// keys takes off, including Up/Down (so they no longer scroll the page; Page
// Up/Down, Space and the scroll wheel still do). Nothing else is intercepted.
//
// Touch: press and hold anywhere that isn't a link. A finger that moves
// before the hold completes is a scroll, so that's left alone. While holding,
// you fly forward and steer toward the finger: left/right of centre turns,
// above/below centre pitches.
//
// After a few idle seconds the flight ends and the view eases back to the
// normal drift.
// ---------------------------------------------------------------------------

export type Flight = {
  active: boolean;
  thrust: number; // 0..1, from holding a finger down
  yaw: number; //    -1 (right) .. 1 (left)
  pitch: number; //  -1 (down) .. 1 (up)
};

const IDLE_LANDING_MS = 4000;
const HOLD_TO_FLY_MS = 350;
const HOLD_SLOP_PX = 10;
const TOUCH_DEADZONE = 0.08;
const TOUCH_REACH = 1.6;

type Control = 'up' | 'down' | 'left' | 'right';

const KEYS: Record<string, Control> = {
  KeyW: 'up',
  KeyS: 'down',
  ArrowUp: 'up',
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

function deadzone(v: number) {
  const a = Math.min(Math.abs(v), 1);
  return a < TOUCH_DEADZONE ? 0 : (Math.sign(v) * (a - TOUCH_DEADZONE)) / (1 - TOUCH_DEADZONE);
}

export function useFlightControls(enabled: boolean) {
  const flight = useRef<Flight>({ active: false, thrust: 0, yaw: 0, pitch: 0 });

  useEffect(() => {
    if (!enabled) return;

    const f = flight.current;
    const released = () => ({ up: false, down: false, left: false, right: false });
    const held: Record<Control, boolean> = released();
    // The finger doing the steering, and one still deciding between a hold
    // and a scroll.
    let touch: { id: number; x: number; y: number } | null = null;
    let pending: { id: number; x: number; y: number } | null = null;
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    let lastInput = 0;

    const syncKeys = () => {
      f.thrust = 0;
      f.yaw = (held.left ? 1 : 0) - (held.right ? 1 : 0);
      f.pitch = (held.up ? 1 : 0) - (held.down ? 1 : 0);
    };

    // Finger left/right of centre turns, above/below climbs and dives. Full
    // turn rate is reached well before the screen edge, so a thumb can reach it.
    const syncTouch = (x: number, y: number) => {
      const steer = (offset: number, half: number) =>
        Math.max(-1, Math.min(1, deadzone(offset / half) * TOUCH_REACH));
      f.thrust = 1;
      f.yaw = -steer(x - window.innerWidth / 2, window.innerWidth / 2);
      f.pitch = -steer(y - window.innerHeight / 2, window.innerHeight / 2);
    };

    const takeOff = () => {
      if (f.active) return;
      f.active = true;
      document.documentElement.dataset.flying = '';
      window.getSelection()?.removeAllRanges();
      // The text dissolves into a sweep of ASCII as you take the controls...
      const main = document.querySelector('main');
      if (main) asciiSweep(main, 'hide');
    };

    const land = () => {
      if (!f.active) return;
      Object.assign(f, { active: false, thrust: 0, yaw: 0, pitch: 0 });
      Object.assign(held, released());
      touch = null;
      delete document.documentElement.dataset.flying;
      // ...and is written back the same way when you let go.
      const main = document.querySelector('main');
      if (main) asciiSweep(main, 'show');
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isEditable(event.target)) return;
      if (event.code === 'Escape') {
        land();
        return;
      }
      const dir = KEYS[event.code];
      if (!dir) return;
      if (!f.active) takeOff();
      event.preventDefault();
      held[dir] = true;
      lastInput = performance.now();
      syncKeys();
    };

    const onKeyUp = (event: KeyboardEvent) => {
      const dir = KEYS[event.code];
      if (!dir) return;
      held[dir] = false;
      lastInput = performance.now();
      if (!touch) syncKeys();
    };

    const onBlur = () => {
      Object.assign(held, released());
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
      const anyKey = Object.values(held).some(Boolean);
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

  return { flight };
}
