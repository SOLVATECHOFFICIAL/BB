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
        return 'text-emerald-200 font-semibold';
      case 'success':
        return 'text-emerald-400';
      case 'warning':
        return 'text-amber-300';
      case 'error':
        return 'text-rose-400';
      default:
        return 'text-emerald-100/90';
    }
  };

  return (
    <section
      aria-label="Developer Bot Terminal"
      className="flex flex-col rounded-xl bg-[#050b06]/85 backdrop-blur-md border border-emerald-500/25 overflow-hidden"
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-emerald-500/20 bg-[#071109]/80">
        <div className="flex items-center gap-2.5 min-w-0">
          <TerminalIcon className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-emerald-50 truncate">
            Bot Command Terminal
          </h2>
          {isRunningScript && (
            <span className="text-xs font-mono text-emerald-300 tabular-nums whitespace-nowrap">
              Running script...
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {QUICK_COMMANDS.map((item) => (
            <button
              key={item.command}
              type="button"
              onClick={() => onRunQuickAction(item.command)}
              className="px-2.5 py-1.5 text-xs font-medium rounded-md bg-emerald-950/60 hover:bg-emerald-900/70 text-emerald-200 border border-emerald-500/20 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-400"
            >
              {item.label}
            </button>
          ))}
          <button
            type="button"
            onClick={onClear}
            aria-label="Clear terminal output"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md bg-transparent hover:bg-emerald-950/60 text-emerald-300/80 hover:text-emerald-100 border border-emerald-500/20 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-400"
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
        className="terminal-scroll h-[380px] sm:h-[430px] overflow-y-auto px-4 py-4 font-mono text-[13px] leading-relaxed space-y-2.5"
        onClick={() => inputRef.current?.focus()}
      >
        {entries.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <p className="text-sm text-emerald-200/80 font-sans">
              Terminal output cleared.
            </p>
            <p className="text-xs text-emerald-400/70 mt-1 font-mono">
              Type &quot;help&quot; or select a quick command above to begin.
            </p>
          </div>
        ) : (
          entries.map((entry) => (
            <div key={entry.id} className="flex items-start gap-3">
              <span className="text-[11px] text-emerald-500/75 tabular-nums select-none pt-0.5 shrink-0">
                {entry.timestamp}
              </span>
              <pre
                className={`whitespace-pre-wrap break-words font-mono flex-1 ${entryTextClass(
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
        className="flex items-center gap-2 px-4 py-3 border-t border-emerald-500/20 bg-[#040905]/90"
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
          placeholder='Enter command (e.g. "help", "hash matrix", "run secret-scan", "matrix charset code")'
          autoComplete="off"
          spellCheck={false}
          className="flex-1 min-w-0 bg-transparent font-mono text-sm text-emerald-50 placeholder:text-emerald-500/50 focus:outline-none"
        />
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#031207] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-300"
        >
          <Play className="w-3.5 h-3.5" aria-hidden="true" />
          Run
        </button>
      </form>
    </section>
  );
}
