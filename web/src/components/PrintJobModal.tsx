import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Printer,
  RotateCcw,
  Scissors,
  X,
} from 'lucide-react';
import {
  buildThermalReceiptLines,
  printReceiptDocument,
  type ReceiptPrintData,
  type ReceiptPrintFormat,
} from '@/lib/printReceipt';
import { ThermalPrinter } from '@/components/ui/thermal-printer';

export interface PrintJobModalProps {
  open: boolean;
  data: ReceiptPrintData | null;
  format: ReceiptPrintFormat;
  onClose: () => void;
}

type PrintJobState = 'printing' | 'done' | 'error';

export function PrintJobModal({ open, data, format, onClose }: PrintJobModalProps) {
  const prefersReducedMotion = useReducedMotion();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const backdropPress = useRef(false);
  const titleId = useId();

  const [jobState, setJobState] = useState<PrintJobState>('printing');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [printKey, setPrintKey] = useState(0);
  const lastRunKeyRef = useRef<string | null>(null);

  const thermalLines = useMemo(
    () => (data ? buildThermalReceiptLines(data) : []),
    [data]
  );

  const runPrint = useCallback(async (target: ReceiptPrintData, fmt: ReceiptPrintFormat) => {
    setJobState('printing');
    setErrorMessage(null);
    const result = await printReceiptDocument(target, fmt);
    if (result.ok) {
      setJobState('done');
    } else {
      setJobState('error');
      setErrorMessage(result.error || 'Could not send job to printer.');
    }
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && data) {
      if (!dialog.open) dialog.showModal();
      const runKey = `${data.salesId}-${format}`;
      if (lastRunKeyRef.current !== runKey) {
        lastRunKeyRef.current = runKey;
        setPrintKey(0);
        void runPrint(data, format);
      }
    } else {
      lastRunKeyRef.current = null;
      if (dialog.open) dialog.close();
    }
  }, [open, data, format, runPrint]);

  const handleExtraCopy = () => {
    if (!data || jobState === 'printing') return;
    setPrintKey((prev) => prev + 1);
    void runPrint(data, format);
  };

  const handleRetry = () => {
    if (!data || jobState === 'printing') return;
    setPrintKey((prev) => prev + 1);
    void runPrint(data, format);
  };

  const tearTimerRef = useRef<number | null>(null);

  const handleTearClose = useCallback(() => {
    if (tearTimerRef.current !== null) return;
    tearTimerRef.current = window.setTimeout(() => {
      tearTimerRef.current = null;
      onClose();
    }, 750);
  }, [onClose]);

  useEffect(() => {
    return () => {
      if (tearTimerRef.current !== null) {
        window.clearTimeout(tearTimerRef.current);
        tearTimerRef.current = null;
      }
    };
  }, []);

  const isA4 = format === 'a4';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={onClose}
      onClose={() => {
        if (open) onClose();
      }}
      onPointerDown={(e) => {
        const dialog = dialogRef.current;
        if (!dialog) {
          backdropPress.current = false;
          return;
        }
        const rect = dialog.getBoundingClientRect();
        backdropPress.current =
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom;
      }}
      onPointerUp={(e) => {
        const dialog = dialogRef.current;
        if (!dialog) {
          backdropPress.current = false;
          return;
        }
        const rect = dialog.getBoundingClientRect();
        const outside =
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom;
        if (backdropPress.current && outside) {
          onClose();
        }
        backdropPress.current = false;
      }}
      className="m-auto w-full max-w-lg"
    >
      {open && data && (
        <div className="flex flex-col gap-4 p-5">
          {/* Header */}
          <div
            className="flex items-start justify-between gap-2 border-b pb-3"
            style={{ borderColor: 'var(--corbel-border)' }}
          >
            <div>
              <h2 id={titleId} className="text-base font-semibold">
                {isA4 ? 'A4 Invoice Print Job' : 'Thermal Receipt Print Job'}
              </h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Invoice #{data.salesId} ·{' '}
                {isA4
                  ? 'A4 Full Sheet'
                  : format === 'thermal58'
                    ? '58mm Compact Thermal'
                    : '80mm Thermal POS'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close print job"
              className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Live Print Status */}
          {jobState === 'printing' && (
            <div
              className="flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium"
              style={{
                borderColor: 'var(--corbel-border)',
                backgroundColor: 'var(--corbel-muted)',
              }}
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" style={{ color: 'var(--corbel-primary)' }} />
              <span>Printing to connected printer...</span>
            </div>
          )}

          {jobState === 'done' && (
            <div
              className="flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium"
              style={{
                borderColor: 'var(--corbel-success)',
                backgroundColor: 'var(--corbel-success-bg)',
                color: 'var(--corbel-success)',
              }}
            >
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>
                Printed cleanly{printKey > 0 ? ` (Copy #${printKey + 1})` : ''}
              </span>
            </div>
          )}

          {jobState === 'error' && (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-medium"
              style={{
                borderColor: 'var(--corbel-danger)',
                backgroundColor: 'var(--corbel-danger-bg)',
                color: 'var(--corbel-danger)',
              }}
            >
              <span className="flex items-center gap-2">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                {errorMessage || 'Print failed'}
              </span>
              <button
                type="button"
                onClick={handleRetry}
                className="corbel-btn-secondary h-7 min-h-0 px-2.5 text-[11px]"
              >
                <RotateCcw className="h-3 w-3" />
                Retry
              </button>
            </div>
          )}

          {/* Printer Animation */}
          {!isA4 ? (
            <ThermalPrinter
              lines={thermalLines}
              model={format === 'thermal58' ? 'EDG-58' : 'EDG-80'}
              caption="ELITEDEV POS PRINTER"
              logoSrc={data.storeLogo || '/brand-logo.png'}
              reprint={false}
              autoTear={0}
              printKey={printKey}
              background="transparent"
              onTear={handleTearClose}
            />
          ) : (
            <div className="flex flex-col items-center">
              {/* A4 Sheet-Fed Office Printer Slot */}
              <div
                className="relative z-10 flex w-full max-w-[380px] items-center justify-between rounded-t-2xl border px-4 py-2.5 shadow-sm"
                style={{
                  backgroundColor: 'var(--corbel-card-elevated)',
                  borderColor: 'var(--corbel-border)',
                }}
              >
                <span className="text-[10px] font-bold tracking-wider uppercase" style={{ color: 'var(--corbel-muted-fg)' }}>
                  OFFICE A4 SHEET PRINTER
                </span>
                <span
                  className="rounded px-1.5 py-0.5 font-mono-num text-[10px] font-semibold"
                  style={{
                    backgroundColor: 'var(--corbel-muted)',
                    color: 'var(--corbel-fg)',
                  }}
                >
                  A4 PORTRAIT
                </span>
              </div>
              <div
                className="relative z-10 h-2 w-full max-w-[380px] rounded-b-md border-x border-b bg-neutral-800"
                style={{ borderColor: 'var(--corbel-border)' }}
                aria-hidden="true"
              />

              {/* Gliding A4 Invoice Sheet */}
              <div className="relative -mt-1 flex w-full justify-center overflow-hidden">
                <motion.div
                  key={printKey}
                  initial={prefersReducedMotion ? { opacity: 0 } : { y: -150, opacity: 0.4 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={{
                    duration: prefersReducedMotion ? 0.15 : 0.7,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  className="max-h-[280px] w-full max-w-[350px] overflow-y-auto rounded-b-lg border border-t-0 border-neutral-200 bg-white p-4 text-[11px] text-neutral-900 shadow-md"
                >
                  <div className="flex items-start justify-between border-b border-neutral-300 pb-2">
                    <div className="flex items-center gap-2">
                      <img
                        src={data.storeLogo || '/brand-logo.png'}
                        alt="Store logo"
                        className="h-8 w-8 shrink-0 object-contain"
                        onError={(e) => {
                          e.currentTarget.src = '/brand-logo.png';
                        }}
                      />
                      <div>
                        <p className="text-xs font-bold text-neutral-900">
                          {data.storeName || 'ELiteDev Garments'}
                        </p>
                        <p className="text-[10px] text-neutral-500">{data.customerName}</p>
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <p className="font-bold">INVOICE #{data.salesId}</p>
                      <p className="text-[10px] text-neutral-500">{data.timestamp}</p>
                    </div>
                  </div>

                  <table className="mt-2 w-full border-collapse text-[10px]">
                    <thead>
                      <tr className="border-b border-neutral-300 text-neutral-500">
                        <th className="py-1 text-left font-medium">Garment</th>
                        <th className="py-1 text-right font-medium">Qty</th>
                        <th className="py-1 text-right font-medium">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200">
                      {data.items.map((item, idx) => (
                        <tr key={idx}>
                          <td className="py-1 pr-2 font-medium">{item.name}</td>
                          <td className="py-1 text-right tabular-nums">{item.qty}</td>
                          <td className="py-1 text-right font-semibold tabular-nums">
                            Rs {Math.round(item.lineTotal).toLocaleString('en-PK')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  <div className="mt-2 flex flex-col gap-0.5 border-t border-neutral-300 pt-2 tabular-nums">
                    <div className="flex justify-between text-[10px] text-neutral-600">
                      <span>Subtotal</span>
                      <span>Rs {Math.round(data.subtotal).toLocaleString('en-PK')}</span>
                    </div>
                    {data.discount > 0 && (
                      <div className="flex justify-between text-[10px] text-emerald-700">
                        <span>Discount</span>
                        <span>-Rs {Math.round(data.discount).toLocaleString('en-PK')}</span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-neutral-800 pt-1 text-xs font-bold">
                      <span>Total ({data.paymentMode})</span>
                      <span>Rs {Math.round(data.total).toLocaleString('en-PK')}</span>
                    </div>
                  </div>
                </motion.div>
              </div>
            </div>
          )}

          {/* Actions */}
          <div
            className="flex flex-col-reverse gap-2 border-t pt-3 sm:flex-row sm:justify-between"
            style={{ borderColor: 'var(--corbel-border)' }}
          >
            <button
              type="button"
              disabled={jobState === 'printing'}
              onClick={handleExtraCopy}
              className="corbel-btn-secondary w-full sm:w-auto"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              Print Extra Copy
            </button>
            <button
              type="button"
              onClick={onClose}
              className="corbel-btn-primary w-full sm:w-auto"
            >
              {!isA4 && <Scissors className="h-3.5 w-3.5" aria-hidden="true" />}
              {isA4 ? 'Done' : 'Tear & Close'}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
