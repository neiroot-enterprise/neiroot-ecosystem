import { useEffect, useRef, useState, type ReactNode } from "react";
import { loadProfilePhotoSource, useProfilePhoto } from "@/shared/lib/profile-photo";
import { Camera, ImagePlus, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/shared/ui/dialog";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/shared/ui/tooltip";
import { EmployeeCardButton } from "./employee-card-ui";

export function ProfileAvatarEditor({ fallback }: { fallback: ReactNode }) {
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const { saved, loading, setSaved } = useProfilePhoto();
  const { photo, original, crop: savedCrop } = saved;
  const [open, setOpen] = useState(false);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [thumbnailOnly, setThumbnailOnly] = useState(false);
  const serverDraft = useRef<Awaited<ReturnType<typeof loadProfilePhotoSource>>>(undefined);
  const [draft, setDraft] = useState<string>();
  const [crop, setCrop] = useState({ zoom: 1, x: 0, y: 0 });
  const [dimensions, setDimensions] = useState({ width: 192, height: 192 });
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const drag = useRef<{ id: number; x: number; y: number } | undefined>(undefined);
  const baseScale = 192 / Math.min(dimensions.width, dimensions.height);
  function constrain(next: typeof crop) {
    const maxX = (dimensions.width * baseScale * next.zoom - 192) / 2;
    const maxY = (dimensions.height * baseScale * next.zoom - 192) / 2;
    return { zoom: next.zoom, x: Math.max(-maxX, Math.min(maxX, next.x)), y: Math.max(-maxY, Math.min(maxY, next.y)) };
  }
  useEffect(() => {
    const element = frame;
    if (!element || !draft || thumbnailOnly) return;
    function wheel(event: WheelEvent) {
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 192 : 1);
      setCrop((current) => {
        const zoom = Math.max(1, Math.min(5, current.zoom * Math.exp(-delta * 0.002)));
        return constrain({ zoom, x: current.x * zoom / current.zoom, y: current.y * zoom / current.zoom });
      });
    }
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [frame, draft, dimensions.width, dimensions.height, thumbnailOnly]);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const preview = useRef<HTMLImageElement>(null);
  function edit(source: string) {
    setThumbnailOnly(false);
    setCrop({ zoom: 1, x: 0, y: 0 });
    setSaveError(false);
    setError("");
    setDraft(source);
  }
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    serverDraft.current = undefined;
    setSourceLoading(true);
    loadProfilePhotoSource(controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (result) {
        serverDraft.current = result;
        setDraft(result.image);
        setCrop(result.crop);
      } else {
        const source = original ?? photo;
        setDraft(source);
        setCrop(savedCrop);
        setThumbnailOnly(!!photo && saved.synced === true && source === photo);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setError("Не удалось загрузить исходное фото. Откройте редактор ещё раз.");
    }).finally(() => {
      if (!controller.signal.aborted) setSourceLoading(false);
    });
    return () => controller.abort();
  }, [open, original, photo, saved.synced, savedCrop]);

  async function persist(value: typeof saved) {
    setSaving(true);
    setSaveError(false);
    try {
      await setSaved(value);
      setOpen(false);
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  }

  function save() {
    const server = serverDraft.current;
    const savedWithoutChanges = server && draft === server.image &&
      crop.zoom === server.crop.zoom && crop.x === server.crop.x && crop.y === server.crop.y;
    if (thumbnailOnly || savedWithoutChanges) {
      setOpen(false);
      return;
    }
    if (!draft) {
      void persist({ crop: { zoom: 1, x: 0, y: 0 } });
      return;
    }
    const image = preview.current;
    if (!image?.naturalWidth) return;
    const source = image;
    const side = Math.min(image.naturalWidth, image.naturalHeight) / crop.zoom;
    const sourceX = (image.naturalWidth - side) / 2 - crop.x / (baseScale * crop.zoom);
    const sourceY = (image.naturalHeight - side) / 2 - crop.y / (baseScale * crop.zoom);

    const canvas = document.createElement("canvas");
    function render(size: number, quality: number) {
      canvas.width = canvas.height = size;
      const context = canvas.getContext("2d");
      if (!context) return;
      context.imageSmoothingQuality = "high";
      context.drawImage(source, sourceX, sourceY, side, side, 0, 0, size, size);
      return canvas.toDataURL("image/jpeg", quality);
    }

    const photo = render(160, 0.8);
    if (!photo) return;
    let largePhoto: string | undefined;
    if (image.naturalWidth >= 320 && image.naturalHeight >= 320) {
      // Highly detailed crops may need slightly stronger compression to fit the API limit.
      for (const quality of [0.9, 0.85, 0.8, 0.75]) {
        const candidate = render(384, quality);
        if (candidate && candidate.length - "data:image/jpeg;base64,".length <= 144000) {
          largePhoto = candidate;
          break;
        }
      }
    }
    void persist({ photo, preview: largePhoto, original: draft, crop });
  }
  return (
    <>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" aria-label="Выбрать фотографию" onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
          setError("Выберите JPG, PNG или WebP до 10 МБ.");
          return;
        }
        const reader = new FileReader();
        reader.onload = () => edit(String(reader.result));
        reader.onerror = () => setError("Не удалось прочитать фотографию.");
        reader.readAsDataURL(file);
      }} />
      <button type="button" disabled={loading || saving} onClick={() => { edit(""); setSourceLoading(true); setOpen(true); }} className="group relative -m-1 size-12 shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Изменить фото профиля">
          {photo ? <img src={photo} alt="" className="size-full rounded-full object-cover" /> : fallback}
          <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/35 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100">
            <Camera className="size-4" aria-hidden="true" />
          </span>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent showCloseButton={false} className="w-[calc(100%-2rem)] sm:max-w-sm">
          <DialogHeader className="text-center">
            <DialogTitle className="leading-6">Фото профиля</DialogTitle>
          </DialogHeader>
          <div className="relative mx-auto size-48">
          <div ref={setFrame} className={`relative mx-auto size-48 touch-none overflow-hidden rounded-full bg-muted ${draft && !thumbnailOnly ? "cursor-grab active:cursor-grabbing" : ""}`}
            onPointerDown={(event) => {
              if (!draft || thumbnailOnly || event.button !== 0) return;
              event.preventDefault();
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
            }}
            onPointerMove={(event) => {
              const previous = drag.current;
              if (!previous || previous.id !== event.pointerId) return;
              const dx = event.clientX - previous.x, dy = event.clientY - previous.y;
              drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
              setCrop((current) => constrain({ ...current, x: current.x + dx, y: current.y + dy }));
            }}
            onPointerUp={() => { drag.current = undefined; }}
            onPointerCancel={() => { drag.current = undefined; }}
            onLostPointerCapture={() => { drag.current = undefined; }}
          >
            {draft ? <img ref={preview} src={draft} draggable={false} alt="Предпросмотр фотографии" className="pointer-events-none absolute max-w-none select-none"
              style={{ width: dimensions.width * baseScale * crop.zoom, height: dimensions.height * baseScale * crop.zoom, left: "50%", top: "50%", transform: `translate(calc(-50% + ${crop.x}px), calc(-50% + ${crop.y}px))` }}
              onError={() => setError("Не удалось открыть изображение.")}
              onLoad={(event) => { setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight }); setError(""); }} />
              : <button type="button" disabled={sourceLoading} className="flex size-full cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" aria-label="Загрузить фото" onClick={() => input.current?.click()}><Camera className="size-10" aria-hidden="true" /></button>}
          </div>
            <div className="pointer-events-none absolute inset-0">
                <Tooltip><TooltipTrigger delay={800} render={<EmployeeCardButton variant="ghost" className="pointer-events-auto absolute right-[2.6px] bottom-[23.2px] size-7 rounded-full border bg-card px-0 shadow-sm hover:bg-muted" disabled={sourceLoading} aria-label={draft ? "Заменить фото" : "Загрузить фото"} onClick={() => input.current?.click()} />}> <ImagePlus aria-hidden="true" /></TooltipTrigger><TooltipContent side="right">{draft ? "Заменить фото" : "Загрузить фото"}</TooltipContent></Tooltip>
                <Tooltip><TooltipTrigger delay={800} render={<EmployeeCardButton variant="ghost" className="pointer-events-auto absolute right-5 bottom-0 size-7 rounded-full border bg-card px-0 text-destructive shadow-sm hover:bg-muted hover:text-destructive" disabled={!draft || sourceLoading} aria-label="Удалить фото" onClick={() => edit("")} />}> <Trash2 aria-hidden="true" /></TooltipTrigger><TooltipContent side="right">Удалить фото</TooltipContent></Tooltip>
            </div>
          </div>
          <p className="text-center text-sm text-muted-foreground">
            {sourceLoading ? "Загрузка исходного фото…" : thumbnailOnly
              ? "Загрузите исходную фотографию, чтобы изменить кадр."
              : draft ? "Перетаскивайте фото. Колесо мыши изменяет масштаб." : "Загрузите фотографию."}
          </p>
          {saveError && <p role="alert" className="text-sm text-destructive">Не удалось сохранить изменения. Попробуйте ещё раз.</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter className="grid grid-cols-2 *:w-full">
            <EmployeeCardButton disabled={saving || sourceLoading || !!error} onClick={save}>Сохранить</EmployeeCardButton>
            <EmployeeCardButton variant="outline" disabled={saving} onClick={() => setOpen(false)}>Отмена</EmployeeCardButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
