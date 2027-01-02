import * as Dialog from "@radix-ui/react-dialog";
import { useDialogReturnFocus } from "../../lib/dialogFocus";
import { WhisperPanel } from "./WhisperPanel";
import type { WhisperAppliedInfo } from "./types";

export function WhisperDialog({
  open,
  onOpenChange,
  onApplied,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApplied?: (info: WhisperAppliedInfo) => void;
}) {
  const onCloseAutoFocus = useDialogReturnFocus(
    open,
    ".lyr-head-actions .whisper-lyr-trigger",
  );
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="timing-overlay" />
        <Dialog.Content
          className="timing-dialog whisper-dialog"
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <header className="timing-head">
            <div>
              <p className="eyebrow">Whisper · офлайн</p>
              <Dialog.Title asChild>
                <h2>Извлечь тайминги</h2>
              </Dialog.Title>
              <Dialog.Description className="timing-subtitle">
                Локальное распознавание речи и выравнивание по вашему тексту.
                Сеть не используется; результат сохраняется отдельно, пока вы не
                примените его к лирике.
              </Dialog.Description>
            </div>
            <div className="timing-head-actions">
              <Dialog.Close asChild>
                <button className="icon-button" type="button" aria-label="Закрыть">
                  ×
                </button>
              </Dialog.Close>
            </div>
          </header>
          <WhisperPanel
            onClose={() => onOpenChange(false)}
            onApplied={onApplied}
          />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
