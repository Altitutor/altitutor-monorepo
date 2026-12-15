"use client";

import Image, { type ImageProps } from "next/image";
import styles from "./reveal-image.module.css";

function prepareReveal(image: HTMLImageElement | null) {
  // Do not hide an image that the browser could have started painting.
  if (image && !image.complete && image.naturalWidth === 0) image.dataset.imagePending = "";
}

export function RevealImage({
  alt,
  className = "",
  src,
  ...props
}: Omit<ImageProps, "src" | "onLoad" | "onError"> & { src: string }) {
  return (
    <Image
      {...props}
      key={src}
      src={src}
      alt={alt}
      ref={prepareReveal}
      className={`${styles.image} ${className}`}
      onLoad={(event) => delete event.currentTarget.dataset.imagePending}
      onError={(event) => delete event.currentTarget.dataset.imagePending}
    />
  );
}
