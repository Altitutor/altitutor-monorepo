"use client";

import {
  Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@altitutor/ui";
import { useMailbox } from "../api/client";
import { NewEmailComposer } from "./NewEmailComposer";

export function PersonEmailDialog({ recipient, onClose }: { recipient: string; onClose: () => void }) {
  const mailbox = useMailbox();

  if (mailbox.data) {
    return <NewEmailComposer mailbox={mailbox.data} recipient={recipient} onClose={onClose} />;
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New email</DialogTitle>
          <DialogDescription>{mailbox.isError ? "Could not load the mailbox." : "Loading mailbox…"}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          {mailbox.isError && <Button onClick={() => void mailbox.refetch()}>Retry</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
