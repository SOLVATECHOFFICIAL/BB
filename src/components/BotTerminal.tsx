import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Play, Trash2, Terminal as TerminalIcon } from 'lucide-react';
import type { TerminalEntry } from '../utils/botCommands';

interface BotTerminalProps {
  entries: TerminalEntry[];
  isRunningScript: boolean;
  onSubmitCommand: (command: string) => void;
  onRunQuickAction: (command: string) => void;
  onClear: () => void;
}

const QUICK_COMMANDS = [
  { label: 'Help', command: 'help' },
  { label: 'Rain Status', command: 'status' },
  { label: 'Secret Scan', command: 'run secret-scan' },
  { label: 'Generate UUID', command: 'uuid' },
  { label: 'Code Rain Mode', command: 'matrix charset code' },
];

export function BotTerminal({
  entries,
  isRunningScript,
  onSubmitCommand,
  onRunQuickAction,
  onClear,
}: BotTerminalProps) {
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const outputRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [entries]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) return;
    setHistory((prev) => [trimmed, ...prev.slice(0, 49)]);
    setHistoryIndex(-1);
    setInput('');
    onSubmitCommand(trimmed);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const nextIdx = Math.min(history.length - 1, historyIndex + 1);
      setHistoryIndex(nextIdx);
      setInput(history[nextIdx]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIndex <= 0) {
        setHistoryIndex(-1);
        setInput('');
      } else {
        const nextIdx = historyIndex - 1;
        setHistoryIndex(nextIdx);
        setInput(history[nextIdx]);
      }
    }
  };

  const entryTextClass = (kind: TerminalEntry['kind']) => {
    switch (kind) {
      case 'command':
        return 'text-emerald-300 font-semibold';
      case 'success':
        return 'text-emerald-400';
      case 'warning':
        return 'text-amber-300';
      case 'error':
        return 'text-rose-400';
      default:
        return 'text-slate-200';
    }
  };

  return (
    <section
      aria-label="Developer Bot Terminal"
      className="flex flex-col rounded-2xl phantom-panel-glow overflow-hidden"
    >
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-slate-800/80 bg-[#070B10]/90">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-lg bg-emerald-500/12 border border-emerald-500/30 flex items-center justify-center shrink-0">
            <TerminalIcon className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-100 truncate">
              PHANTOM Command Terminal
            </h2>
            {isRunningScript && (
              <p className="text-[11px] font-mono text-emerald-400 tabular-nums">
                Running script...
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {QUICK_COMMANDS.map((item) => (
            <button
              key={item.command}
              type="button"
              onClick={() => onRunQuickAction(item.command)}
              className="min-h-[34px] px-2.5 py-1 text-xs font-medium rounded-lg bg-[#0F151E] hover:bg-[#16202C] text-slate-200 border border-slate-800 hover:border-emerald-500/35 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-400"
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            onClick={onClear}
            aria-label="Clear terminal output"
            className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg bg-transparent hover:bg-rose-500/10 text-slate-400 hover:text-rose-300 border border-slate-800 hover:border-rose-500/30 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-400"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Clear
          </button>
        </div>
      </div>

      {/* Output Stream */}
      <div
        ref={outputRef}
        data-testid="terminal-output"
        className="terminal-scroll h-[360px] sm:h-[440px] overflow-y-auto px-4 sm:px-5 py-4 bg-[#040608]/95 font-mono text-[13px] leading-relaxed space-y-2.5"
        onClick={() => inputRef.current?.focus()}
      >
        {entries.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <p className="text-sm text-slate-200 font-sans font-medium">
              Terminal output cleared.
            </p>
            <p className="text-xs text-slate-500 mt-1 font-mono">
              Type &quot;help&quot; or select a quick command above to begin.
            </p>
          </div>
        ) : (
          entries.map((entry) => (
            <div key={entry.id} className="flex items-start gap-3">
              <span className="text-[11px] text-slate-600 tabular-nums select-none pt-0.5 shrink-0">
                {entry.timestamp}
              </span>
              <pre
                className={`whitespace-pre-wrap break-words font-mono flex-1 min-w-0 ${entryTextClass(
                  entry.kind
                )}`}
              >
                {entry.text}
              </pre>
            </div>
          ))
        )}
      </div>

      {/* Prompt Input */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2.5 px-4 sm:px-5 py-3 border-t border-slate-800/80 bg-[#070B10]/95"
      >
        <label htmlFor="bot-terminal-input" className="sr-only">
          Bot command input
        </label>
        <span
          aria-hidden="true"
          className="font-mono text-sm font-semibold text-emerald-400 select-none shrink-0"
        >
          $
        </span>
        <input
          ref={inputRef}
          id="bot-terminal-input"
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder='Enter command (e.g. "help", "hash matrix", "run secret-scan")'
          autoComplete="off"
          spellCheck={false}
          className="flex-1 min-w-0 min-h-[38px] bg-transparent font-mono text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none"
        />
        <button
          type="submit"
          className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#022C1D] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-300"
        >
          <Play className="w-3.5 h-3.5" aria-hidden="true" />
          Run
        </button>
      </form>
    </section>
  );
}
