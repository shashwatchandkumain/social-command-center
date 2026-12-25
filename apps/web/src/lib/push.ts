import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { create } from 'zustand';
import { api, messageOf } from './api.ts';

/**
 * Notifications on this device, also while the site is closed. The browser asks for permission, and its own
 * push service delivers them. "install" means an iPhone or iPad, which allows it only for sites on the Home Screen.
 */
type PushState = 'unknown' | 'unsupported' | 'install' | 'blocked' | 'off' | 'on';
const CHECKED = 'scc-push-checked';

const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const useStore = create<{ state: PushState; busy: boolean }>(() => ({ state: 'unknown', busy: false }));
const set = (state: PushState) => useStore.setState({ state });

async function existing(): Promise<PushSubscription | null> {
  const worker = await navigator.serviceWorker.getRegistration('/');
  return (await worker?.pushManager.getSubscription()) ?? null;
}

let looked = false;
async function look(): Promise<void> {
  if (looked) return;
  looked = true;
  if (!supported()) return set(isApple() && !standalone() ? 'install' : 'unsupported');
  if (Notification.permission === 'denied') return set('blocked');
  const found = Notification.permission === 'granted' ? await existing().catch(() => null) : null;
  set(found ? 'on' : 'off');
  // The server may have lost track of this browser. Once a day it is reminded, without a sound.
  if (found && Date.now() - Number(localStorage.getItem(CHECKED) ?? 0) > 86_400_000) await subscribe(true).catch(() => undefined);
}

async function subscribe(quiet: boolean): Promise<boolean> {
  const { publicKey } = await api.get<{ publicKey: string }>('/push');
  await navigator.serviceWorker.register('/sw.js');
  const worker = await navigator.serviceWorker.ready;
  let device = await worker.pushManager.getSubscription();
  const key = device?.options.applicationServerKey;
  if (device && (!key || toBase64Url(key) !== publicKey)) {
    await device.unsubscribe();
    device = null;
  }
  device ??= await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  const { endpoint, keys } = device.toJSON();
  const { sent } = await api.post<{ sent: boolean }>('/push/devices', { endpoint, keys, quiet });
  localStorage.setItem(CHECKED, String(Date.now()));
  return sent;
}
const toBase64Url = (buffer: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function turnOn(): Promise<void> {
  if (useStore.getState().busy) return;
  useStore.setState({ busy: true });
  try {
    const answer = await Notification.requestPermission();
    if (answer !== 'granted') {
      set(answer === 'denied' ? 'blocked' : 'off');
      if (answer === 'denied') toast.error('Notifications are blocked for this site. Allow them in the browser’s site settings.');
      return;
    }
    if (await subscribe(false)) toast.success('Notifications are on for this device.');
    else toast.error('This browser’s notification service did not answer. Try again in a moment.');
    set('on');
  } catch (err) {
    toast.error(err instanceof DOMException ? 'This browser could not turn on notifications.' : messageOf(err));
    set('off');
  } finally {
    useStore.setState({ busy: false });
  }
}

/** Also called when signing out, so a shared device does not keep showing someone's news. */
export async function turnOff(): Promise<void> {
  if (!supported()) return;
  const device = await existing().catch(() => null);
  if (device) {
    await api.del('/push/devices', { endpoint: device.endpoint }).catch(() => undefined);
    await device.unsubscribe().catch(() => false);
  }
  localStorage.removeItem(CHECKED);
  if (Notification.permission !== 'denied') set('off');
}

export function usePush() {
  const { state, busy } = useStore();
  useEffect(() => void look(), []);
  return { state, busy, turnOn, turnOff };
}

// ── Installing ──

interface InstallEvent extends Event {
  prompt: () => Promise<unknown>;
  userChoice: Promise<{ outcome: string }>;
}
let waiting: InstallEvent | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
/** The browser offers this once, early, so it has to be caught before the page is drawn. */
export function catchInstall(): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    waiting = e as InstallEvent;
    changed();
  });
  window.addEventListener('appinstalled', () => {
    waiting = null;
    changed();
  });
}
export function useInstall() {
  const [, draw] = useState(0);
  useEffect(() => {
    const l = () => draw((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return {
    installed: standalone(),
    /** Null when the browser does not offer it. */
    install: waiting && (() => void waiting?.prompt().then(() => ((waiting = null), changed()))),
    apple: isApple(),
  };
}
