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
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJjaXBoZXJib3QtZGV2Iiwicm9sZSI6ImVuZ2luZWVyIiwiaWF0IjoxNzY1MjI4ODAwfQ.sample_signature';

export function CryptoLabView() {
  const [payload, setPayload] = useState('cipherbot://matrix-rain-v1');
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
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Input Pane */}
      <section
        aria-label="Payload Input"
        className="lg:col-span-5 rounded-xl bg-[#050b06]/85 backdrop-blur-md border border-emerald-500/25 p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-emerald-50">
              Crypto &amp; Encoding Lab
            </h2>
            <p className="text-xs text-emerald-300/75 mt-0.5">
              Client-side SHA-256 hashing, Base64/Hex conversion, entropy, and JWT inspection.
            </p>
          </div>
        </div>

        <div>
          <label
            htmlFor="crypto-payload-input"
            className="block text-xs font-medium text-emerald-200 mb-1.5"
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
            className="w-full px-3 py-2.5 text-xs font-mono rounded-lg bg-[#030704]/90 border border-emerald-500/25 text-emerald-50 placeholder:text-emerald-500/45 focus:outline-none focus:border-emerald-400"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPayload(SAMPLE_JWT)}
            className="px-3 py-1.5 text-xs font-medium rounded-md bg-emerald-950/60 hover:bg-emerald-900/70 text-emerald-200 border border-emerald-500/20 transition-colors whitespace-nowrap"
          >
            Load Sample JWT
          </button>
          <button
            type="button"
            onClick={() => setPayload('')}
            className="px-3 py-1.5 text-xs font-medium rounded-md bg-transparent hover:bg-emerald-950/60 text-emerald-300/80 border border-emerald-500/20 transition-colors whitespace-nowrap"
          >
            Clear Input
          </button>
        </div>

        {/* Entropy Summary */}
        <div className="pt-3 border-t border-emerald-500/20 grid grid-cols-3 gap-3 text-xs">
          <div>
            <span className="block text-emerald-400/70">Length</span>
            <span className="font-mono font-semibold text-emerald-100 tabular-nums">
              {entropy.length} chars
            </span>
          </div>
          <div>
            <span className="block text-emerald-400/70">Shannon</span>
            <span className="font-mono font-semibold text-emerald-100 tabular-nums">
              {entropy.bitsPerChar} b/ch
            </span>
          </div>
          <div>
            <span className="block text-emerald-400/70">Rating</span>
            <span className="font-mono font-semibold text-emerald-300">
              {entropy.rating}
            </span>
          </div>
        </div>
      </section>

      {/* Output Pane */}
      <section
        aria-label="Computed Outputs"
        className="lg:col-span-7 rounded-xl bg-[#050b06]/85 backdrop-blur-md border border-emerald-500/25 divide-y divide-emerald-500/15 overflow-hidden"
      >
        {/* SHA-256 */}
        <div className="p-4 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-emerald-300">SHA-256 Digest</span>
            <button
              type="button"
              onClick={() => handleCopy('sha256', sha256)}
              aria-label="Copy SHA-256 digest"
              className="inline-flex items-center gap-1 text-xs text-emerald-300/80 hover:text-emerald-100 transition-colors"
            >
              {copiedKey === 'sha256' ? (
                <>
                  <Check className="w-3.5 h-3.5" aria-hidden="true" /> Copied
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
            className="font-mono text-xs text-emerald-50 break-all tabular-nums"
          >
            {sha256 || 'Enter text to compute SHA-256 digest.'}
          </p>
        </div>

        {/* Base64 Encode */}
        <div className="p-4 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-emerald-300">Base64 Encoded</span>
            <button
              type="button"
              onClick={() => handleCopy('b64', base64Encoded)}
              aria-label="Copy Base64 encoded output"
              className="inline-flex items-center gap-1 text-xs text-emerald-300/80 hover:text-emerald-100 transition-colors"
            >
              {copiedKey === 'b64' ? (
                <>
                  <Check className="w-3.5 h-3.5" aria-hidden="true" /> Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" /> Copy
                </>
              )}
            </button>
          </div>
          <p data-testid="crypto-base64" className="font-mono text-xs text-emerald-50 break-all">
            {base64Encoded || 'Enter text to encode as Base64.'}
          </p>
        </div>

        {/* Base64 Decode */}
        <div className="p-4 space-y-1.5">
          <span className="block text-xs font-medium text-emerald-300">
            Base64 Decoded (if input is Base64)
          </span>
          <p className="font-mono text-xs text-emerald-100/85 break-all">
            {!payload
              ? 'Paste Base64 text to decode.'
              : base64Decoded.ok
              ? base64Decoded.value
              : base64Decoded.error}
          </p>
        </div>

        {/* Hex */}
        <div className="p-4 space-y-1.5">
          <span className="block text-xs font-medium text-emerald-300">UTF-8 Hex Bytes</span>
          <p className="font-mono text-xs text-emerald-100/85 break-all tabular-nums">
            {hexEncoded || 'Enter text to view hexadecimal byte representation.'}
          </p>
        </div>

        {/* JWT Inspector */}
        <div className="p-4 space-y-1.5">
          <span className="block text-xs font-medium text-emerald-300">JWT Inspector</span>
          {jwtResult.valid ? (
            <pre className="font-mono text-xs text-emerald-200 whitespace-pre-wrap break-words bg-[#030704]/70 rounded-lg p-3 border border-emerald-500/15">
              {JSON.stringify(
                { header: jwtResult.header, payload: jwtResult.payload },
                null,
                2
              )}
            </pre>
          ) : (
            <p className="font-mono text-xs text-emerald-400/70">{jwtResult.error}</p>
          )}
        </div>
      </section>
    </div>
  );
}
