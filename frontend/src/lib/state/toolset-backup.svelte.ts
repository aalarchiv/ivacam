/// Automatische Sicherung von Werkzeugliste und Maschinenprofil (O-323).
///
/// Nach jeder Änderung (10 s Ruhe) legt die App zwei Stände in
/// `werkzeuge-sicherung.json` im Anwendungsdatenordner ab:
///   `aktuell` — der letzte Stand
///   `vorher`  — der Stand davor (Rotation)
///
/// Ablage über das Store-Plugin (wie die Zuletzt-verwendet-Liste), damit die
/// Dateirechte im Desktop-Betrieb nicht extra freigegeben werden müssen. Im
/// Browser/Android gibt es keinen Dateizugriff — dort ist die Sicherung aus.
///
/// Wiederherstellen: Werkzeugliste → Import; der Eintrag `aktuell` enthält
/// `tools` und `machine`, der Import liest `tools`.

import { isTauri } from '../api/env';
import { project } from './project.svelte';

const DATEI = 'werkzeuge-sicherung.json';
const RUHE_MS = 10_000;

let gestartet = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let letzterInhalt = '';

interface Sicherung {
  gespeichert: string;
  version: number;
  tools: unknown;
  machine: unknown;
}

async function ablegen(text: string): Promise<void> {
  const { Store } = await import('@tauri-apps/plugin-store');
  const store = await Store.load(DATEI);
  const alt = await store.get<string>('aktuell');
  if (typeof alt === 'string' && alt.trim().length > 0) {
    await store.set('vorher', alt);
  }
  await store.set('aktuell', text);
  await store.save();
}

function plane(text: string): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void ablegen(text).catch(() => {
      // Sicherung ist Beiwerk — ein Fehler darf die App nicht stören.
    });
  }, RUHE_MS);
}

/// Einmal beim Start aufrufen. Beobachtet Werkzeugliste und Maschine.
export function startToolsetBackup(): void {
  if (gestartet || !isTauri()) return;
  gestartet = true;
  $effect.root(() => {
    $effect(() => {
      const sicherung: Sicherung = {
        gespeichert: new Date().toISOString(),
        version: 1,
        tools: $state.snapshot(project.data.tools),
        machine: $state.snapshot(project.data.machine),
      };
      // Der Zeitstempel allein ist keine Änderung — nur der Inhalt zählt.
      const inhalt = JSON.stringify({ tools: sicherung.tools, machine: sicherung.machine });
      if (inhalt === letzterInhalt) return;
      letzterInhalt = inhalt;
      plane(JSON.stringify(sicherung, null, 1));
    });
  });
}
