import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";

const path = "/api/v2/me/profile/photo";
type PhotoInput = components["schemas"]["ProfilePhotoInput"];
type ResponsePhoto = components["schemas"]["ProfilePhoto"];
type ResponseSource = components["schemas"]["ProfilePhotoSource"];

export async function loadProfilePhotoSource(signal: AbortSignal) {
  const result = await api<ResponseSource | undefined>(`${path}/source`, { signal });
  if (!result) return;
  return { image: `data:${result.mediaType};base64,${result.data}`, crop: result.crop };
}

type ProfilePhoto = {
  preview?: string;
  synced?: boolean;
  photo?: string;
  original?: string;
  crop: { zoom: number; x: number; y: number };
};

const emptyPhoto = { crop: { zoom: 1, x: 0, y: 0 } };
// Keep the original and its crop together, including files larger than Web Storage allows.
function accessPhoto(subject: string, value?: ProfilePhoto): Promise<ProfilePhoto> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("neiroot-profile-photos", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("photos");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction("photos", value ? "readwrite" : "readonly");
      const store = transaction.objectStore("photos");
      const read = value ? undefined : store.get(subject);
      if (value?.photo) store.put(value, subject);
      else if (value) store.delete(subject);
      transaction.oncomplete = () => resolve(value ?? read?.result ?? emptyPhoto);
      transaction.onabort = () => reject(transaction.error);
      db.close();
    };
  });
}

const ProfilePhotoContext = createContext<{
  saved: ProfilePhoto;
  loading: boolean;
  setSaved: (value: ProfilePhoto) => Promise<void>;
} | null>(null);

export function ProfilePhotoProvider({ subject, children }: { subject: string; children: ReactNode }) {
  const [saved, setPhoto] = useState<ProfilePhoto>(emptyPhoto);
  const [loading, setLoading] = useState(true);
  const client = useQueryClient();
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const local = accessPhoto(subject).catch((): ProfilePhoto => emptyPhoto);
    const remote = api<ResponsePhoto>(path, { signal: controller.signal }).catch(() => undefined);
    void Promise.all([local, remote]).then(([cached, result]) => {
      if (!active) return;
      const photo = result?.photo ? `data:image/jpeg;base64,${result.photo}` : undefined;
      // Keep old local-only photos private until the user explicitly saves.
      if (!result || cached.photo === photo || (!cached.synced && !photo)) setPhoto(cached);
      else setPhoto({ ...emptyPhoto, photo, original: photo, synced: true });
      setLoading(false);
    });
    return () => { active = false; controller.abort(); };
  }, [subject]);

  async function setSaved(value: ProfilePhoto) {
    const body: PhotoInput = {
      photo: value.photo?.split(",")[1] ?? "",
      preview: value.preview?.split(",")[1],
      original: value.original?.split(",")[1],
      crop: value.original ? value.crop : undefined,
    };
    const result = await api<ResponsePhoto>(path, { method: "PUT", body: JSON.stringify(body) });
    const photo = result.photo ? `data:image/jpeg;base64,${result.photo}` : undefined;
    setPhoto({ ...emptyPhoto, photo, synced: true });
    // The local copy is only needed to migrate avatars saved by earlier versions.
    await accessPhoto(subject, emptyPhoto).catch(() => undefined);
    for (const key of ["employees", "employee"]) {
      void client.invalidateQueries({ queryKey: [key] });
    }
  }
  return <ProfilePhotoContext.Provider value={{ saved, loading, setSaved }}>{children}</ProfilePhotoContext.Provider>;
}

export function useProfilePhoto() {
  const context = useContext(ProfilePhotoContext);
  if (!context) throw new Error("Missing ProfilePhotoProvider");
  return context;
}
