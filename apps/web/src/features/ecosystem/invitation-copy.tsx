import { useState, useEffect, useRef } from "react";
import { Copy, Check } from "lucide-react";
import { EmployeeCardButton, assignmentPencilClassName } from "./employee-card-ui";

export function useInvitationCopy(url?: string) {
  const [linkCopied, setLinkCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const revision = useRef(0);
  const ownWrite = useRef(false);
  const writeTimeout = useRef<number | undefined>(undefined);
  useEffect(() => {
    setLinkCopied(false);
    setCopyError(false);
    if (!url) return;
    const clipboard = navigator.clipboard;
    const supportsChange = clipboard && "onclipboardchange" in clipboard;
    async function checkClipboard(changed: boolean) {
      const current = revision.current;
      let matches: boolean | undefined;
      try {
        const permission = await navigator.permissions.query({ name: "clipboard-read" as PermissionName });
        if (permission.state === "granted" && document.hasFocus()) {
          matches = await clipboard.readText() === url;
        }
      } catch {
        // Lack of read access does not invalidate a successful write.
      }
      if (current !== revision.current) return;
      if (matches !== undefined) setLinkCopied(matches);
      else if (changed) setLinkCopied(false);
    }
    const check = () => void checkClipboard(false);
    const changed = () => {
      // Chrome also reports our own write, sometimes after writeText resolves.
      if (ownWrite.current) {
        ownWrite.current = false;
        return;
      }
      revision.current++;
      void checkClipboard(true);
    };
    check();
    window.addEventListener("focus", check);
    if (supportsChange) clipboard.addEventListener("clipboardchange", changed);
    else {
      document.addEventListener("copy", changed);
      document.addEventListener("cut", changed);
    }
    const interval = supportsChange ? undefined : window.setInterval(check, 1000);
    return () => {
      revision.current++;
      ownWrite.current = false;
      window.clearTimeout(writeTimeout.current);
      window.clearInterval(interval);
      window.removeEventListener("focus", check);
      clipboard?.removeEventListener("clipboardchange", changed);
      document.removeEventListener("copy", changed);
      document.removeEventListener("cut", changed);
    };
  }, [url]);
  async function copyLink() {
    if (!url) return;
    const current = ++revision.current;
    window.clearTimeout(writeTimeout.current);
    ownWrite.current = !!navigator.clipboard && "onclipboardchange" in navigator.clipboard;
    try {
      await navigator.clipboard.writeText(url);
      if (current !== revision.current) return;
      setLinkCopied(true);
      setCopyError(false);
      writeTimeout.current = window.setTimeout(() => { ownWrite.current = false; }, 500);
    } catch {
      if (current !== revision.current) return;
      ownWrite.current = false;
      setCopyError(true);
    }
  }
  return { linkCopied, copyError, copyLink };
}

export function InvitationCopyButton({ linkCopied, copyLink, tooltipSide }: ReturnType<typeof useInvitationCopy> & { tooltipSide?: "right" | "bottom" }) {
  const label = linkCopied ? "Скопировано" : "Копировать ссылку";
  return (
    <EmployeeCardButton type="button" variant="ghost" className={assignmentPencilClassName + " px-0"} aria-label={label} title={label} tooltipSide={tooltipSide} onClick={copyLink}>
      {linkCopied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </EmployeeCardButton>
  );
}
