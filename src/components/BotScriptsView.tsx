import { useState, type FormEvent } from 'react';
import { Play, Plus, Trash2 } from 'lucide-react';
import type { BotScript } from '../utils/botCommands';

interface BotScriptsViewProps {
  scripts: BotScript[];
  activeScriptId: string | null;
  onRunScript: (script: BotScript) => void;
  onAddScript: (script: Omit<BotScript, 'id' | 'isCustom'>) => void;
  onDeleteScript: (id: string) => void;
}

export function BotScriptsView({
  scripts,
  activeScriptId,
  onRunScript,
  onAddScript,
  onDeleteScript,
}: BotScriptsViewProps) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<BotScript['category']>('Custom');
  const [description, setDescription] = useState('');
  const [stepsText, setStepsText] = useState('');
  const [formError, setFormError] = useState('');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanSteps = stepsText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    if (!cleanName) {
      setFormError('Enter a script name before saving.');
      return;
    }
    if (cleanSteps.length === 0) {
      setFormError('Add at least one execution log step (one per line).');
      return;
    }

    setFormError('');
    const slug = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    onAddScript({
      name: cleanName,
      category,
      description:
        description.trim() || `Custom developer automation macro (${cleanSteps.length} steps).`,
      command: `run ${slug || 'custom-macro'}`,
      steps: cleanSteps,
    });

    setName('');
    setDescription('');
    setStepsText('');
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Scripts List */}
      <section
        aria-label="Automation Scripts"
        className="lg:col-span-7 rounded-2xl phantom-panel overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-800/80 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-100">
              Automation Scripts
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Execute built-in audit workflows or your saved macros in the terminal.
            </p>
          </div>
          <span className="text-xs font-mono text-emerald-400 tabular-nums whitespace-nowrap">
            {scripts.length} scripts
          </span>
        </div>

        <div className="divide-y divide-slate-800/75">
          {scripts.map((script) => {
            const isRunning = activeScriptId === script.id;
            return (
              <div
                key={script.id}
                className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#121A24]/70 transition-colors"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                    <span className="font-medium text-emerald-400">{script.category}</span>
                    <span aria-hidden="true" className="text-slate-700">·</span>
                    <span className="font-mono text-slate-300">{script.command}</span>
                    <span aria-hidden="true" className="text-slate-700">·</span>
                    <span className="tabular-nums">{script.steps.length} steps</span>
                  </div>
                  <h3 className="text-sm font-semibold text-slate-100">{script.name}</h3>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {script.description}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {script.isCustom && (
                    <button
                      type="button"
                      onClick={() => onDeleteScript(script.id)}
                      aria-label={`Delete ${script.name}`}
                      className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 border border-slate-800 hover:border-rose-500/30 transition-colors focus-visible:outline-2 focus-visible:outline-emerald-400"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onRunScript(script)}
                    disabled={isRunning}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#022C1D] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-300"
                  >
                    <Play className="w-3.5 h-3.5" aria-hidden="true" />
                    {isRunning ? 'Running...' : 'Run Script'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Create Macro Form */}
      <section
        aria-label="Create Bot Macro"
        className="lg:col-span-5 rounded-2xl phantom-panel p-5"
      >
        <h2 className="text-base font-semibold text-slate-100">
          Create Custom Macro
        </h2>
        <p className="text-xs text-slate-400 mt-1 mb-4">
          Save repeatable developer checklists or log sequences locally in your browser.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="macro-name"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Macro Name
            </label>
            <input
              id="macro-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Pre-Deploy Sanity Check"
              className="w-full min-h-[42px] px-3 py-2 text-sm rounded-xl phantom-inset text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label
              htmlFor="macro-category"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Category
            </label>
            <select
              id="macro-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as BotScript['category'])}
              className="w-full min-h-[42px] px-3 py-2 text-sm rounded-xl phantom-inset text-slate-100 focus:outline-none focus:border-emerald-500"
            >
              <option value="Custom">Custom</option>
              <option value="Security">Security</option>
              <option value="Network">Network</option>
              <option value="Dependencies">Dependencies</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="macro-desc"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Summary (optional)
            </label>
            <input
              id="macro-desc"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What this automation checks"
              className="w-full min-h-[42px] px-3 py-2 text-sm rounded-xl phantom-inset text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label
              htmlFor="macro-steps"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Execution Steps (one line per step)
            </label>
            <textarea
              id="macro-steps"
              rows={4}
              value={stepsText}
              onChange={(e) => setStepsText(e.target.value)}
              placeholder={'Checking environment variables...\nVerifying production bundle size...\nMacro complete: ready to deploy.'}
              className="w-full px-3 py-2.5 text-xs font-mono rounded-xl phantom-inset text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
            />
          </div>

          {formError && (
            <p role="alert" className="text-xs text-rose-400">
              {formError}
            </p>
          )}

          <button
            type="submit"
            className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#022C1D] transition-colors focus-visible:outline-2 focus-visible:outline-emerald-300"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Save Bot Macro
          </button>
        </form>
      </section>
    </div>
  );
}
