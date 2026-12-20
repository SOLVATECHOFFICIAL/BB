import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BUILTIN_BOT_SCRIPTS,
  type BotScript,
  type TerminalEntry,
  executeBotCommand,
  formatTimeStamp,
} from '../utils/botCommands';
import { type MatrixConfig } from '../utils/matrixEngine';
import { BotTerminal } from './BotTerminal';
import { BotScriptsView } from './BotScriptsView';

const STORAGE_SCRIPTS_KEY = 'phantom_custom_scripts_v1';

interface TerminalWorkspaceViewProps {
  matrixConfig: MatrixConfig;
  onUpdateMatrixConfig: (patch: Partial<MatrixConfig>) => void;
}

function loadCustomScripts(): BotScript[] {
  try {
    const raw = localStorage.getItem(STORAGE_SCRIPTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BotScript[]) : [];
  } catch {
    return [];
  }
}

function createEntry(
  kind: TerminalEntry['kind'],
  text: string
): TerminalEntry {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: formatTimeStamp(),
    kind,
    text,
  };
}

export function TerminalWorkspaceView({
  matrixConfig,
  onUpdateMatrixConfig,
}: TerminalWorkspaceViewProps) {
  const [subView, setSubView] = useState<'terminal' | 'scripts'>('terminal');
  const [customScripts, setCustomScripts] = useState<BotScript[]>(loadCustomScripts);
  const [activeScriptId, setActiveScriptId] = useState<string | null>(null);
  const [entries, setEntries] = useState<TerminalEntry[]>(() => [
    createEntry('success', 'PHANTOM local sandbox terminal ready.'),
    createEntry('output', 'Type "help" to list available commands or launch a script from Scripts.'),
  ]);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SCRIPTS_KEY, JSON.stringify(customScripts));
    } catch {
      // Ignore storage errors
    }
  }, [customScripts]);

  useEffect(() => {
    return () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
    };
  }, []);

  const allScripts = [...BUILTIN_BOT_SCRIPTS, ...customScripts];

  const runScript = useCallback((script: BotScript) => {
    setSubView('terminal');
    setActiveScriptId(script.id);
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];

    setEntries((prev) => [
      ...prev,
      createEntry('command', `$ ${script.command}`),
      createEntry('output', `Executing ${script.name} (${script.steps.length} steps)...`),
    ]);

    script.steps.forEach((step, index) => {
      const timerId = window.setTimeout(() => {
        const isLast = index === script.steps.length - 1;
        setEntries((prev) => [
          ...prev,
          createEntry(isLast ? 'success' : 'output', step),
        ]);
        if (isLast) {
          setActiveScriptId(null);
        }
      }, (index + 1) * 320);
      timersRef.current.push(timerId);
    });
  }, []);

  const handleSubmitCommand = useCallback(
    async (command: string) => {
      setEntries((prev) => [...prev, createEntry('command', `$ ${command}`)]);
      const effect = await executeBotCommand(command, matrixConfig, customScripts);
      if (effect.clearTerminal) {
        setEntries([]);
        return;
      }
      if (effect.matrixPatch) {
        onUpdateMatrixConfig(effect.matrixPatch);
      }
      if (effect.entries.length > 0) {
        setEntries((prev) => [
          ...prev,
          ...effect.entries.map((entry) => createEntry(entry.kind, entry.text)),
        ]);
      }
      if (effect.triggerScriptId) {
        const target = allScripts.find((s) => s.id === effect.triggerScriptId);
        if (target) {
          runScript(target);
        }
      }
    },
    [allScripts, customScripts, matrixConfig, onUpdateMatrixConfig, runScript]
  );

  const handleAddScript = (script: Omit<BotScript, 'id' | 'isCustom'>) => {
    const id = `custom-${Date.now().toString(36)}`;
    setCustomScripts((prev) => [...prev, { ...script, id, isCustom: true }]);
  };

  const handleDeleteScript = (id: string) => {
    setCustomScripts((prev) => prev.filter((item) => item.id !== id));
  };

  return (
    <div className="space-y-4 phantom-view-enter">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-100">
            Bot Terminal
          </h1>
          <p className="text-xs text-slate-400">
            Interactive sandbox terminal, diagnostics, and custom automation macros.
          </p>
        </div>

        <div className="inline-flex p-1 rounded-xl phantom-panel self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setSubView('terminal')}
            className={`min-h-[36px] px-4 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
              subView === 'terminal'
                ? 'bg-emerald-500 text-[#022C1D] font-semibold'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            Terminal
          </button>
          <button
            type="button"
            onClick={() => setSubView('scripts')}
            className={`min-h-[36px] px-4 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap tabular-nums ${
              subView === 'scripts'
                ? 'bg-emerald-500 text-[#022C1D] font-semibold'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            Scripts ({allScripts.length})
          </button>
        </div>
      </div>

      {subView === 'terminal' ? (
        <BotTerminal
          entries={entries}
          isRunningScript={Boolean(activeScriptId)}
          onSubmitCommand={(cmd) => void handleSubmitCommand(cmd)}
          onRunQuickAction={(cmd) => void handleSubmitCommand(cmd)}
          onClear={() => setEntries([])}
        />
      ) : (
        <BotScriptsView
          scripts={allScripts}
          activeScriptId={activeScriptId}
          onRunScript={runScript}
          onAddScript={handleAddScript}
          onDeleteScript={handleDeleteScript}
        />
      )}
    </div>
  );
}
