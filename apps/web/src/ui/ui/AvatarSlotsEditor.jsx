import { useProductTranslation } from "../../app/i18n/ProductLocaleContext.jsx";
import { ELECKOI_FAILURE_CODES } from "@shared/contracts/errors/codes";
import { DesktopError } from "@shared/foundation/DesktopError";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "@phosphor-icons/react";
import { Avatar } from "./Avatar.jsx";
import { AvatarCropModal } from "./AvatarCropModal.jsx";
import { cropGif, isGifFile } from "./cropGif.js";
import { assetFetchSrc } from "../../app/services/assets.js";
import { resolveFailure } from "../../utils/failureText.js";

const PORTRAIT_OUTPUT_WIDTH = 900;
const SQUARE_OUTPUT_WIDTH = 420;

function readBlob(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error || new DesktopError(ELECKOI_FAILURE_CODES.mediaInvalid, "图片读取失败", { what: "头像图片" }));
    reader.readAsDataURL(blob);
  });
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new DesktopError(ELECKOI_FAILURE_CODES.mediaInvalid, "图片解码失败", { what: "头像图片" }));
    };
    image.src = url;
  });
}

function centerCropBounds(image, outputWidth, outputHeight) {
  const targetAspect = outputWidth / outputHeight;
  const sourceAspect = image.naturalWidth / image.naturalHeight;
  let sourceWidth = image.naturalWidth;
  let sourceHeight = image.naturalHeight;
  let sourceX = 0;
  let sourceY = 0;

  if (sourceAspect > targetAspect) {
    sourceWidth = image.naturalHeight * targetAspect;
    sourceX = (image.naturalWidth - sourceWidth) / 2;
  } else {
    sourceHeight = image.naturalWidth / targetAspect;
    sourceY = (image.naturalHeight - sourceHeight) / 2;
  }

  return { x: sourceX, y: sourceY, width: sourceWidth, height: sourceHeight, outputWidth, outputHeight };
}

function centerCropPng(image, crop) {
  const canvas = document.createElement("canvas");
  canvas.width = crop.outputWidth;
  canvas.height = crop.outputHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new DesktopError(ELECKOI_FAILURE_CODES.inputUnsupported, "当前设备无法处理图片", { what: "设备上的图片处理能力" });
  context.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.outputWidth, crop.outputHeight);
  return canvas.toDataURL("image/png", 0.95);
}

async function sourceToFile(source, name) {
  const response = await fetch(assetFetchSrc(source));
  if (!response.ok) throw new DesktopError(ELECKOI_FAILURE_CODES.ioFailed, "头像图片读取失败", { operation: "read" });
  const blob = await response.blob();
  return new File([blob], name, { type: blob.type || "image/png" });
}

export function avatarSetFromPersona(persona, owner = "assistant") {
  if (owner === "user") {
    return {
      circle: persona?.user_avatar || "",
      square: persona?.user_square || "",
      portrait: persona?.user_portrait || "",
    };
  }
  return {
    circle: persona?.assistant_avatar || "",
    square: persona?.assistant_square || "",
    portrait: persona?.assistant_cover || "",
  };
}

function PreviewButton({ className, src, name, label, disabled = false, onClick }) {
  const tUi = useProductTranslation();
  return (
    <button type="button" className={`avatar-manager-preview-button ${className}`} aria-label={tUi("更换{value0}", {value0: label})} disabled={disabled} onClick={onClick}>
      <Avatar src={src} name={name} thumbnail={false} className="avatar-manager-result-avatar" />
      <span>{label}</span>
    </button>
  );
}

export function AvatarManagerEditor({ value, name, saving = false, onBack, onChange, renderPresentation }) {
  const tUi = useProductTranslation();
  const inputRef = useRef(null);
  const uploadRef = useRef(null);
  const [avatars, setAvatars] = useState(() => ({ circle: "", square: "", portrait: "", ...(value || {}) }));
  const [sourceFile, setSourceFile] = useState(null);
  const [cropRequest, setCropRequest] = useState(null);
  const [reading, setReading] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const busy = saving || reading || preparing;

  useEffect(() => () => uploadRef.current?.abort(), []);

  async function updateAvatars(nextAvatars) {
    await onChange(nextAvatars);
    setAvatars(nextAvatars);
  }

  function chooseImage() {
    if (!busy) inputRef.current?.click();
  }

  async function receiveImage(event) {
    const file = event.target.files?.[0] || null;
    event.target.value = "";
    if (!file || uploadRef.current) return;
    const upload = new AbortController();
    uploadRef.current = upload;
    setReading(true);
    setError("");
    try {
      const image = await loadImage(file);
      upload.signal.throwIfAborted();
      const crops = [
        centerCropBounds(image, PORTRAIT_OUTPUT_WIDTH, Math.round(PORTRAIT_OUTPUT_WIDTH * 4 / 3)),
        centerCropBounds(image, SQUARE_OUTPUT_WIDTH, SQUARE_OUTPUT_WIDTH),
      ];
      const [portrait, square] = isGifFile(file)
        ? await Promise.all((await cropGif(file, crops, upload.signal)).map(readBlob))
        : crops.map(crop => centerCropPng(image, crop));
      upload.signal.throwIfAborted();
      const nextAvatars = { portrait, square, circle: square };
      await updateAvatars(nextAvatars);
      setSourceFile(file);
    } catch (nextError) {
      if (!upload.signal.aborted) setError(resolveFailure(nextError, { fallback: tUi("图片处理失败，请稍后重试。") }).text);
    } finally {
      uploadRef.current = null;
      if (!upload.signal.aborted) setReading(false);
    }
  }

  async function openCrop(kind) {
    if (busy) return;
    const existing = kind === "portrait" ? avatars.portrait : avatars.square || avatars.circle;
    if (!sourceFile && !existing) {
      chooseImage();
      return;
    }

    setPreparing(true);
    setError("");
    try {
      const file = sourceFile || await sourceToFile(existing, kind === "portrait" ? "rectangle-avatar.png" : "square-avatar.png");
      setCropRequest({ kind, file });
    } catch (nextError) {
      setError(resolveFailure(nextError, { fallback: tUi("头像图片读取失败") }).text);
    } finally {
      setPreparing(false);
    }
  }

  async function saveCrop(croppedFile) {
    setError("");
    try {
      const cropped = await readBlob(croppedFile);
      if (!cropped) throw new DesktopError(ELECKOI_FAILURE_CODES.mediaInvalid, "图片处理失败", { what: "裁剪后的图片" });
      const nextAvatars = cropRequest?.kind === "portrait"
        ? { ...avatars, portrait: cropped }
        : { ...avatars, circle: cropped, square: cropped };
      await updateAvatars(nextAvatars);
      setCropRequest(null);
    } catch (nextError) {
      setError(resolveFailure(nextError, { fallback: tUi("头像保存失败，请稍后重试。") }).text);
      throw nextError;
    }
  }

  const mediaControls = <>
    <input ref={inputRef} className="avatar-manager-file-input" type="file"
      accept="image/png,image/jpeg,image/webp,image/gif" onChange={receiveImage} />
    <AvatarCropModal
      file={cropRequest?.file || null}
      title={cropRequest?.kind === "portrait" ? tUi("调整矩形头像") : tUi("调整圆形与方形头像")}
      cropWidth={cropRequest?.kind === "portrait" ? 210 : 250}
      cropHeight={cropRequest?.kind === "portrait" ? 280 : 250}
      cropRadius={cropRequest?.kind === "portrait" ? "12px" : "8px"}
      showCircleGuide={cropRequest?.kind === "shared"}
      outputShape={cropRequest?.kind === "portrait" ? "portrait" : "square"}
      outputWidth={cropRequest?.kind === "portrait" ? PORTRAIT_OUTPUT_WIDTH : SQUARE_OUTPUT_WIDTH}
      onCancel={() => setCropRequest(null)} onSave={saveCrop}
    />
  </>;
  if (renderPresentation) return <>
    {renderPresentation({ avatars, busy, error, chooseImage, openCrop, cropping: Boolean(cropRequest) })}
    {mediaControls}
  </>;

  return (
    <section className="profile-avatar-manager-page" aria-busy={busy || undefined}>
      <header className="avatar-manager-header">
        <div className="avatar-manager-heading">
          <button type="button" className="avatar-manager-back" onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
            <span>{tUi("返回用户资料")}</span>
          </button>
          <h1>{tUi("头像管理")}</h1>
        </div>
      </header>

      <div className="avatar-manager-results">
        <section className="avatar-manager-result-group is-portrait" aria-labelledby="rectangle-avatar-heading">
          <header>
            <h2 id="rectangle-avatar-heading">{tUi("矩形头像")}</h2>
            <button type="button" disabled={busy} onClick={() => openCrop("portrait")}>{tUi("调整裁剪")}</button>
          </header>
          <PreviewButton
            className="is-portrait"
            src={avatars.portrait}
            name={name}
            label={tUi("矩形头像")}
            disabled={busy}
            onClick={chooseImage}
          />
        </section>

        <section className="avatar-manager-result-group is-shared" aria-labelledby="shared-avatar-heading">
          <header>
            <h2 id="shared-avatar-heading">{tUi("圆形与方形")}</h2>
            <button type="button" disabled={busy} onClick={() => openCrop("shared")}>{tUi("调整裁剪")}</button>
          </header>
          <div className="avatar-manager-shared-previews">
            <PreviewButton
              className="is-circle"
              src={avatars.circle || avatars.square}
              name={name}
              label={tUi("圆形头像")}
              disabled={busy}
              onClick={chooseImage}
            />
            <PreviewButton
              className="is-square"
              src={avatars.square || avatars.circle}
              name={name}
              label={tUi("方形头像")}
              disabled={busy}
              onClick={chooseImage}
            />
          </div>
        </section>
      </div>

      {error ? <p className="avatar-manager-error" role="alert">{error}</p> : null}

      {mediaControls}
    </section>
  );
}
