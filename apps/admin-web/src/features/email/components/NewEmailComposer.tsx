"use client";

import { useId } from "react";
import { type MailboxData } from "../types";
import { EmailComposer, type RegisterDraftClose } from "./EmailComposer";

export function NewEmailComposer({
  mailbox,
  onClose,
  recipient,
  registerForClose,
}: {
  mailbox: MailboxData;
  onClose: () => void;
  recipient?: string;
  registerForClose?: RegisterDraftClose;
}) {
  const id = useId();

  return (
    <EmailComposer
      dialogTitle="New email"
      draft={{
        id: `local:compose:${id}`,
        threadId: "",
        sender: mailbox.mailboxAddress,
        subject: "",
        bodyText: "",
        to: recipient ? [recipient] : [],
        cc: [],
        bcc: [],
        draft: true,
        draftMode: "new",
        removed: false,
      }}
      mailbox={mailbox}
      signature={mailbox.signature}
      disabledReason={mailbox.configured ? undefined : "Connect the Microsoft mailbox to compose email."}
      createOnEdit
      registerForClose={registerForClose}
      onClose={onClose}
    />
  );
}
