"use client";

import { NewRepoForm } from "@/components/NewRepoForm";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

/** A button that opens the new-repository pipeline in a dialog. */
export function NewRepo({
  owner,
  owners,
  initialOwner,
  className,
  children,
}: {
  owner: string;
  owners?: string[];
  initialOwner?: string;
  className: string;
  children: React.ReactNode;
}) {
  return (
    <Dialog>
      <DialogTrigger className={className}>{children}</DialogTrigger>
      <DialogContent className="newdlg">
        <div className="hd">
          <DialogTitle>New repository</DialogTitle>
          <DialogClose className="ib" aria-label="Close">
            ✕
          </DialogClose>
        </div>
        <NewRepoForm owner={owner} owners={owners} initialOwner={initialOwner} />
      </DialogContent>
    </Dialog>
  );
}
