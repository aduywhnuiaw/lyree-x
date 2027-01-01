import { memo, useEffect, useRef, useState } from "react";

export type DraftInputProps = {
  value: string;
  onCommit: (value: string) => boolean | void;
  className?: string;
  ariaLabel?: string;
  placeholder?: string;
  title?: string;
  disabled?: boolean;
  cellRow?: number;
  cellCol?: number;
  onFocus?: () => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  onBlur?: () => void;
};

/**
 * Text/time input that keeps a local draft while focused and commits on blur,
 * Enter or Escape. Parent re-renders never interrupt typing.
 */
export const DraftInput = memo(function DraftInput({
  value,
  onCommit,
  className,
  ariaLabel,
  placeholder,
  title,
  disabled,
  cellRow,
  cellCol,
  onFocus,
  onKeyDown,
  onBlur,
}: DraftInputProps) {
  const [draft, setDraft] = useState(value);
  const focusedRef = useRef(false);
  const skipCommitRef = useRef(false);
  const draftRef = useRef(value);
  draftRef.current = draft;

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(value);
    }
  }, [value]);

  return (
    <input
      className={`lyr-input${className ? ` ${className}` : ""}`}
      value={draft}
      aria-label={ariaLabel}
      placeholder={placeholder}
      title={title}
      disabled={disabled}
      spellCheck={false}
      data-cell-row={cellRow}
      data-cell-col={cellCol}
      onFocus={(event) => {
        focusedRef.current = true;
        onFocus?.();
        event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
      }}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        focusedRef.current = false;
        if (skipCommitRef.current) {
          skipCommitRef.current = false;
          setDraft(value);
          onBlur?.();
          return;
        }
        if (draftRef.current !== value) {
          const accepted = onCommit(draftRef.current);
          if (accepted === false) {
            setDraft(value);
          }
        }
        onBlur?.();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          skipCommitRef.current = true;
          setDraft(value);
          event.currentTarget.blur();
          return;
        }
        if (event.key === "Enter" && !onKeyDown) {
          event.preventDefault();
          event.currentTarget.blur();
          return;
        }
        onKeyDown?.(event);
      }}
    />
  );
});
