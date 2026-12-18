"use client";
import { useActionState, useEffect, useRef } from "react";
import type { ActionState } from "@/lib/action-state";
import ui from "./ui.module.css";

type Failure<S> = Extract<S, { ok: false }>;

type Props<S extends ActionState> = {
  action: (state: Awaited<S>, formData: FormData) => Promise<S>;
  children: React.ReactNode;
  /** Renders a failed state inside the form; defaults to the error message. */
  renderError?: (state: Failure<S>) => React.ReactNode;
  className?: string;
  /** Close the surrounding <details> (reply / edit / confirm) once the action succeeds. */
  closeDetailsOnSuccess?: boolean;
  "aria-label"?: string;
};

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/**
 * A server-action form that shows a domain error inline instead of failing the
 * page, and disables its controls while the action runs.
 */
export function ActionForm<S extends ActionState = ActionState>({
  action,
  children,
  renderError,
  className,
  closeDetailsOnSuccess,
  ...rest
}: Props<S>) {
  const [state, formAction, pending] = useActionState<S, FormData>(action, null as Awaited<S>);
  const ref = useRef<HTMLFormElement>(null);
  const submitted = useRef<[string, FormDataEntryValue][]>([]);

  useEffect(() => {
    const form = ref.current;
    if (!form || !state) return;
    if (state.ok) {
      if (closeDetailsOnSuccess) form.closest("details")?.removeAttribute("open");
      return;
    }
    // React resets the form after every action; on an error, give people their input back.
    for (const [name, value] of submitted.current) {
      const field = form.elements.namedItem(name) as Field | null;
      if (typeof value === "string" && field && "value" in field && field.type !== "hidden") field.value = value;
    }
  }, [state, closeDetailsOnSuccess]);

  return (
    <form
      ref={ref}
      action={formAction}
      onSubmit={(e) => {
        submitted.current = [...new FormData(e.currentTarget)];
      }}
      className={className}
      aria-busy={pending}
      {...rest}
    >
      {/* Disabled while the action runs, so a double click doesn't submit twice. */}
      <fieldset disabled={pending} className={ui.fieldset}>
        {children}
        {state &&
          !state.ok &&
          (renderError ? (
            renderError(state as Failure<S>)
          ) : (
            <p role="alert" className={ui.error}>
              {state.error}
            </p>
          ))}
      </fieldset>
    </form>
  );
}
