import { useState, useEffect } from "react";
import { Copy, CheckCircle2 } from "lucide-react";
import { EmployeeCardButton } from "./employee-card-ui";

export function useInvitationCopy(url?: string) {
  const [linkCopied, setLinkCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  useEffect(() => {
    setLinkCopied(false);
    setCopyError(false);
  }, [url]);
  useEffect(() => {
    if (!url) return;
    let disposed = false;
    let checking = false;
    async function checkClipboard() {
      if (checking || !document.hasFocus()) return;
      checking = true;
      try {
        const permission = await navigator.permissions.query({ name: "clipboard-read" as PermissionName });
        const matches = permission.state === "granted" && await navigator.clipboard.readText() === url;
        if (!disposed && document.hasFocus()) setLinkCopied(matches);
      } catch {
        if (!disposed) setLinkCopied(false);
      } finally {
        checking = false;
      }
    }
    const clear = () => setLinkCopied(false);
    void checkClipboard();
    const interval = window.setInterval(checkClipboard, 1000);
    window.addEventListener("focus", checkClipboard);
    window.addEventListener("blur", clear);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      window.removeEventListener("focus", checkClipboard);
      window.removeEventListener("blur", clear);
    };
  }, [url]);
  async function copyLink() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopyError(false);
      try {
        setLinkCopied(await navigator.clipboard.readText() === url);
      } catch {
        setLinkCopied(false);
      }
    } catch {
      setLinkCopied(false);
      setCopyError(true);
    }
  }
  return { linkCopied, copyError, copyLink };
}

export function InvitationCopyButton({ linkCopied, copyLink, tooltipSide }: ReturnType<typeof useInvitationCopy> & { tooltipSide?: "right" | "bottom" }) {
  const label = linkCopied ? "Скопировано" : "Копировать ссылку";
  return (
    <EmployeeCardButton type="button" variant="ghost" className="size-6 px-0" aria-label={label} title={label} tooltipSide={tooltipSide} onClick={copyLink}>
      {linkCopied ? <CheckCircle2 aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </EmployeeCardButton>
  );
}
