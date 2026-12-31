import { Spinner } from "@fluentui/react-components";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import "./form.css";

export type FormFeedback = { text: string; intent: "info" | "error" | "success" };
type TaskFormProps = ComponentPropsWithoutRef<"form"> & { pending?: boolean };

export function TaskForm({ pending, className, ...props }: TaskFormProps) {
  return <form {...props} aria-busy={pending} className={["db-task-form", className].filter(Boolean).join(" ")} />;
}

export function FormActions({ children }: { children: ReactNode }) {
  return <div className="db-form-actions">{children}</div>;
}

export function FormStatus({ feedback, pending }: { feedback?: FormFeedback; pending?: string }) {
  return <>
    <div className="db-form-status" role="status">
      {pending ? <><Spinner size="extra-tiny" aria-hidden="true" />{pending}</> : undefined}
      {!pending && feedback?.intent !== "error" ? feedback?.text : undefined}
    </div>
    <div className="db-form-status" role="alert">{feedback?.intent === "error" ? feedback.text : undefined}</div>
  </>;
}
