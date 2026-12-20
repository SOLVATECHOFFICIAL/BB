import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import {
  analyzeEntropy,
  computeSha256,
  decodeJwtPayload,
  fromBase64,
  toBase64,
  toHex,
} from '../utils/botCommands';

const SAMPLE_JWT =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJwaGFudG9tLW9wZXJhdG9yIiwicm9sZSI6ImVuZ2luZWVyIiwiaWF0IjoxNzY1MjI4ODAwfQ.sample_signature';

export function CryptoLabView() {
  const [payload, setPayload] = useState('phantom://matrix-rain-v1');
  const [sha256, setSha256] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!payload) {
      setSha256('');
      return;
    }
    computeSha256(payload).then((digest) => {
      if (!cancelled) setSha256(digest);
    });
    return () => {
      cancelled = true;
    };
  }, [payload]);

  const base64Encoded = payload ? toBase64(payload) : '';
  const base64Decoded = fromBase64(payload);
  const hexEncoded = payload ? toHex(payload) : '';
  const entropy = analyzeEntropy(payload);
  const jwtResult = decodeJwtPayload(payload);

  const handleCopy = async (key: string, value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // Clipboard may be restricted in headless contexts
    }
  };

  return (
    <div className="space-y-4 phantom-view-enter">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-100">
          Crypto Lab
        </h1>
        <p className="text-xs text-slate-400">
          Client-side SHA-256 hashing, Base64/Hex conversion, Shannon entropy, and JWT inspection.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Input Pane */}
        <section
          aria-label="Payload Input"
          className="lg:col-span-5 rounded-2xl phantom-panel-glow p-5 space-y-4"
        >
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Payload Input
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              All transformations execute locally inside your browser.
            </p>
          </div>

          <div>
            <label
              htmlFor="crypto-payload-input"
              className="block text-xs font-medium text-slate-300 mb-1.5"
            >
              Input Payload or Token
            </label>
            <textarea
              id="crypto-payload-input"
              rows={6}
              value={payload}
              onChange={(e) => setPayload(e.target.value)}
              placeholder="Type text, Base64 string, or paste a JWT token..."
              spellCheck={false}
              className="w-full px-3.5 py-2.5 text-xs font-mono rounded-xl phantom-inset text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPayload(SAMPLE_JWT)}
              className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium rounded-xl bg-[#10161E] hover:bg-[#17212E] text-emerald-300 border border-emerald-500/30 transition-colors whitespace-nowrap"
            >
              Load Sample JWT
            </button>
            <button
              type="button"
              onClick={() => setPayload('')}
              className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium rounded-xl bg-transparent hover:bg-[#10161E] text-slate-400 hover:text-slate-200 border border-slate-800 transition-colors whitespace-nowrap"
            >
              Clear Input
            </button>
          </div>

          {/* Entropy Summary */}
          <div className="pt-4 border-t border-slate-800/80 grid grid-cols-3 gap-3 text-xs">
            <div>
              <span className="block text-slate-500">Length</span>
              <span className="font-mono font-semibold text-slate-100 tabular-nums">
                {entropy.length} chars
              </span>
            </div>
            <div>
              <span className="block text-slate-500">Shannon</span>
              <span className="font-mono font-semibold text-slate-100 tabular-nums">
                {entropy.bitsPerChar} b/ch
              </span>
            </div>
            <div>
              <span className="block text-slate-500">Rating</span>
              <span className="font-mono font-semibold text-emerald-400">
                {entropy.rating}
              </span>
            </div>
          </div>
        </section>

        {/* Output Pane */}
        <section
          aria-label="Computed Outputs"
          className="lg:col-span-7 rounded-2xl phantom-panel divide-y divide-slate-800/80 overflow-hidden"
        >
          {/* SHA-256 */}
          <div className="p-4 sm:p-5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-emerald-400">SHA-256 Digest</span>
              <button
                type="button"
                onClick={() => handleCopy('sha256', sha256)}
                aria-label="Copy SHA-256 digest"
                className="min-h-[30px] inline-flex items-center gap-1 px-2 text-xs text-slate-400 hover:text-slate-100 transition-colors rounded-lg"
              >
                {copiedKey === 'sha256' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" /> Copy
                  </>
                )}
              </button>
            </div>
            <p
              data-testid="crypto-sha256"
              className="font-mono text-xs text-slate-100 break-all tabular-nums"
            >
              {sha256 || 'Enter text to compute SHA-256 digest.'}
            </p>
          </div>

          {/* Base64 Encode */}
          <div className="p-4 sm:p-5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-emerald-400">Base64 Encoded</span>
              <button
                type="button"
                onClick={() => handleCopy('b64', base64Encoded)}
                aria-label="Copy Base64 encoded output"
                className="min-h-[30px] inline-flex items-center gap-1 px-2 text-xs text-slate-400 hover:text-slate-100 transition-colors rounded-lg"
              >
                {copiedKey === 'b64' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" /> Copy
                  </>
                )}
              </button>
            </div>
            <p data-testid="crypto-base64" className="font-mono text-xs text-slate-100 break-all">
              {base64Encoded || 'Enter text to encode as Base64.'}
            </p>
          </div>

          {/* Base64 Decode */}
          <div className="p-4 sm:p-5 space-y-1.5">
            <span className="block text-xs font-medium text-emerald-400">
              Base64 Decoded (if input is Base64)
            </span>
            <p className="font-mono text-xs text-slate-300 break-all">
              {!payload
                ? 'Paste Base64 text to decode.'
                : base64Decoded.ok
                ? base64Decoded.value
                : base64Decoded.error}
            </p>
          </div>

          {/* Hex */}
          <div className="p-4 sm:p-5 space-y-1.5">
            <span className="block text-xs font-medium text-emerald-400">UTF-8 Hex Bytes</span>
            <p className="font-mono text-xs text-slate-300 break-all tabular-nums">
              {hexEncoded || 'Enter text to view hexadecimal byte representation.'}
            </p>
          </div>

          {/* JWT Inspector */}
          <div className="p-4 sm:p-5 space-y-2">
            <span className="block text-xs font-medium text-emerald-400">JWT Inspector</span>
            {jwtResult.valid ? (
              <pre className="font-mono text-xs text-emerald-200 whitespace-pre-wrap break-words phantom-inset rounded-xl p-3.5 overflow-x-auto">
                {JSON.stringify(
                  { header: jwtResult.header, payload: jwtResult.payload },
                  null,
                  2
                )}
              </pre>
            ) : (
              <p className="font-mono text-xs text-slate-500">{jwtResult.error}</p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
