"use client";

import Image, { type ImageProps } from "next/image";
import styles from "./reveal-image.module.css";

function prepareReveal(image: HTMLImageElement | null) {
  // An image already loaded at hydration does not need a reveal.
  if (image && !image.complete) image.dataset.imagePending = "";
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
