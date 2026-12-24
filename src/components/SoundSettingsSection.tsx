import React, { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw, Upload, Volume2, VolumeX, X } from 'lucide-react';
import {
  MAX_CUSTOM_AUDIO_BYTES,
  SOUND_CATALOG,
  SOUND_PRESET_LABELS,
  clearCustomSoundCache,
  loadSoundPrefs,
  previewSound,
  resetSoundPrefs,
  saveSoundPrefs,
  subscribeSoundPrefs,
  type SoundEventId,
  type SoundPreferences,
  type SoundPresetId,
} from '../utils/soundEngine';
import { ToggleSwitch } from './ToggleSwitch';

interface SoundSettingsSectionProps {
  isAdmin: boolean;
  hideHeader?: boolean;
}

export const SoundSettingsSection: React.FC<SoundSettingsSectionProps> = ({
  isAdmin,
  hideHeader = false,
}) => {
  const [prefs, setPrefs] = useState<SoundPreferences>(() => loadSoundPrefs());
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => subscribeSoundPrefs(setPrefs), []);

  const visibleCatalog = SOUND_CATALOG.filter((item) => !item.adminOnly || isAdmin);

  const updatePrefs = (updater: (prev: SoundPreferences) => SoundPreferences) => {
    setPrefs((prev) => saveSoundPrefs(updater(prev)));
  };

  const handleToggleMaster = (enabled: boolean) => {
    updatePrefs((prev) => ({ ...prev, enabled }));
    if (enabled) previewSound('notification');
  };

  const handleVolumeChange = (volume: number) => {
    updatePrefs((prev) => ({ ...prev, volume }));
  };

  const handleToggleEvent = (id: SoundEventId, enabled: boolean) => {
    updatePrefs((prev) => ({
      ...prev,
      events: {
        ...prev.events,
        [id]: { ...prev.events[id], enabled },
      },
    }));
    if (enabled) previewSound(id);
  };

  const handlePresetChange = (id: SoundEventId, preset: SoundPresetId) => {
    updatePrefs((prev) => ({
      ...prev,
      events: {
        ...prev.events,
        [id]: { ...prev.events[id], preset },
      },
    }));
    previewSound(id, preset);
  };

  const handleUploadFile = (id: SoundEventId, file: File | null) => {
    if (!file) return;
    setNotice(null);
    if (!file.type.startsWith('audio/')) {
      setNotice({ tone: 'warn', text: 'Select an audio file (.mp3, .wav, .ogg, or .m4a).' });
      return;
    }
    if (file.size > MAX_CUSTOM_AUDIO_BYTES) {
      setNotice({
        tone: 'warn',
        text: 'Audio file must be 250 KB or smaller for instant offline playback.',
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : null;
      if (!dataUrl || !dataUrl.startsWith('data:audio/')) {
        setNotice({ tone: 'warn', text: 'Could not read that audio file.' });
        return;
      }
      updatePrefs((prev) => ({
        ...prev,
        events: {
          ...prev.events,
          [id]: {
            ...prev.events[id],
            enabled: true,
            preset: 'custom',
            customDataUrl: dataUrl,
            customName: file.name.slice(0, 48),
          },
        },
      }));
      setNotice({ tone: 'ok', text: `Custom sound saved: ${file.name}` });
      setTimeout(() => previewSound(id, 'custom'), 40);
    };
    reader.onerror = () => {
      setNotice({ tone: 'warn', text: 'Failed to load audio file.' });
    };
    reader.readAsDataURL(file);
  };

  const handleClearCustom = (id: SoundEventId) => {
    const oldUrl = prefs.events[id].customDataUrl;
    clearCustomSoundCache(oldUrl);
    updatePrefs((prev) => ({
      ...prev,
      events: {
        ...prev.events,
        [id]: {
          ...prev.events[id],
          preset: 'classic',
          customDataUrl: null,
          customName: null,
        },
      },
    }));
    setNotice({ tone: 'ok', text: 'Reset sound back to Studio default.' });
  };

  const handleResetAll = () => {
    resetSoundPrefs();
    setNotice({ tone: 'ok', text: 'All sounds reset to default.' });
    previewSound('success');
  };

  return (
    <section className="space-y-3">
      {hideHeader ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-[11px] text-zinc-400">
            Instant custom tones while the site is open. When closed, Web Push uses your device tone and custom vibration pattern.
          </p>
          <button
            type="button"
            onClick={handleResetAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-[#11111A] hover:bg-[#19142B] hover:border-[#8B5CF6]/40 text-zinc-300 text-[12px] font-medium px-2.5 py-1.5 transition cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-[13px] font-semibold text-zinc-300">Sounds &amp; Alerts</h3>
            <p className="text-[12px] text-zinc-500 mt-0.5">
              Instant custom tones while the site is open. When closed, Web Push uses your device tone and custom vibration pattern.
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-[#11111A] hover:bg-[#19142B] hover:border-[#8B5CF6]/40 text-zinc-300 text-[12px] font-medium px-2.5 py-1.5 transition cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        </div>
      )}

      <div className="rounded-xl border border-zinc-800 bg-[#11111A] divide-y divide-zinc-800/80 overflow-hidden">
        {/* Master switch + volume */}
        <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                prefs.enabled
                  ? 'bg-[#8B5CF6]/15 text-[#A78BFA]'
                  : 'bg-zinc-800/80 text-zinc-500'
              }`}
            >
              {prefs.enabled ? (
                <Volume2 className="w-5 h-5" />
              ) : (
                <VolumeX className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-[14px] font-semibold text-zinc-100 leading-tight">
                Automatic Sounds
              </p>
              <p className="text-[12px] text-zinc-400 mt-0.5">
                {prefs.enabled
                  ? 'On — plays automatically on your device'
                  : 'Muted — no in-app sounds will play'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <div className="flex items-center gap-2 min-w-[140px]">
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(prefs.volume * 100)}
                onChange={(e) => handleVolumeChange(Number(e.target.value) / 100)}
                onMouseUp={() => prefs.enabled && previewSound('notification')}
                onTouchEnd={() => prefs.enabled && previewSound('notification')}
                aria-label="Sound volume"
                className="w-24 accent-[#8B5CF6] cursor-pointer"
              />
              <span className="text-[12px] font-mono text-zinc-400 w-9 text-right">
                {Math.round(prefs.volume * 100)}%
              </span>
            </div>
            <ToggleSwitch
              checked={prefs.enabled}
              onChange={handleToggleMaster}
              label="Automatic Sounds"
            />
          </div>
        </div>

        {/* Per-event sound customization */}
        {visibleCatalog.map((item) => {
          const cfg = prefs.events[item.id];
          const isMuted = !prefs.enabled || !cfg.enabled;
          return (
            <div
              key={item.id}
              className="p-3.5 sm:px-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <p
                  className={`text-[13px] font-semibold leading-tight ${
                    isMuted ? 'text-zinc-500' : 'text-zinc-100'
                  }`}
                >
                  {item.label}
                </p>
                <p className="text-[12px] text-zinc-500 mt-0.5">
                  {item.description}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <select
                  value={cfg.preset}
                  onChange={(e) =>
                    handlePresetChange(item.id, e.target.value as SoundPresetId)
                  }
                  aria-label={`${item.label} tone`}
                  className="rounded-lg border border-zinc-800 bg-[#0B0B12] text-zinc-200 text-[12px] px-2.5 py-1.5 focus:outline-none focus:border-[#8B5CF6]/60 cursor-pointer"
                >
                  <option value="classic">{SOUND_PRESET_LABELS.classic}</option>
                  <option value="chime">{SOUND_PRESET_LABELS.chime}</option>
                  <option value="pulse">{SOUND_PRESET_LABELS.pulse}</option>
                  {cfg.customDataUrl && (
                    <option value="custom">
                      {cfg.customName ? `Custom: ${cfg.customName}` : 'Custom File'}
                    </option>
                  )}
                </select>

                <button
                  type="button"
                  onClick={() => previewSound(item.id)}
                  title="Test sound"
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-[#0B0B12] hover:bg-[#19142B] hover:border-[#8B5CF6]/40 text-zinc-200 text-[12px] px-2.5 py-1.5 transition cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 text-[#A78BFA]" />
                  Test
                </button>

                <input
                  ref={(el) => {
                    fileInputRefs.current[item.id] = el;
                  }}
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    handleUploadFile(item.id, file);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRefs.current[item.id]?.click()}
                  title="Upload custom audio (max 250 KB)"
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-[#0B0B12] hover:bg-[#19142B] hover:border-[#8B5CF6]/40 text-zinc-300 text-[12px] px-2.5 py-1.5 transition cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload
                </button>

                {cfg.customDataUrl && (
                  <button
                    type="button"
                    onClick={() => handleClearCustom(item.id)}
                    title="Remove custom sound"
                    className="inline-flex items-center justify-center rounded-lg border border-zinc-800 bg-[#0B0B12] hover:border-rose-500/40 hover:text-rose-300 text-zinc-400 p-1.5 transition cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}

                <ToggleSwitch
                  checked={cfg.enabled}
                  onChange={(checked) => handleToggleEvent(item.id, checked)}
                  label={item.label}
                />
              </div>
            </div>
          );
        })}
      </div>

      {notice && (
        <p
          className={`text-[12px] px-1 ${
            notice.tone === 'warn' ? 'text-amber-300' : 'text-[#C4B5FD]'
          }`}
        >
          {notice.text}
        </p>
      )}
    </section>
  );
};
