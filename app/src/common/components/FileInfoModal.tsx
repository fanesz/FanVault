import { useEffect, useState } from "react";
import { FileMetadataList } from "@components/FileMetadataList";
import { ModalSheet } from "@components/ModalSheet";
import type { FileItem } from "@stores/index";

export interface FileInfoModalProps {
  file: FileItem | null;
  onClose: () => void;
}

export function FileInfoModal({ file, onClose }: FileInfoModalProps) {
  const [renderedFile, setRenderedFile] = useState<FileItem | null>(file);

  useEffect(() => {
    if (file) {
      setRenderedFile(file);
    }
  }, [file]);

  const activeFile = file ?? renderedFile;

  return (
    <ModalSheet
      open={file !== null}
      title="Informasi file"
      onClose={onClose}
      maxWidthClass="max-w-md"
    >
      {activeFile && <FileMetadataList file={activeFile} variant="surface" />}
    </ModalSheet>
  );
}
