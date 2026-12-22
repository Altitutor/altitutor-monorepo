import Image, { type ImageProps } from "next/image";
import styles from "./reveal-image.module.css";

// Install the listeners before the parser reaches any images. A priority image
// can load before React hydrates. If scripting is unavailable, CSS leaves the
// image visible and the browser displays it normally.
const imageRevealScript = `
  (() => {
    const reveal = (event) => {
      const image = event.target;
      if (!(image instanceof HTMLImageElement) || !image.hasAttribute("data-image-pending")) return;
      const show = () => image.removeAttribute("data-image-pending");
      const fail = () => {
        image.setAttribute("data-image-failed", "");
        show();
      };
      if (event.type === "load") image.decode().then(show, fail);
      else fail();
    };
    document.addEventListener("load", reveal, true);
    document.addEventListener("error", reveal, true);
    document.documentElement.setAttribute("data-image-reveal", "");
  })();
`;

export function ImageRevealScript() {
  return <script dangerouslySetInnerHTML={{ __html: imageRevealScript }} />;
}

export function RevealImage({
  alt,
  className = "",
  src,
  ...props
}: ImageProps) {
  return (
    <Image
      {...props}
      key={typeof src === "string" ? src : undefined}
      alt={alt}
      src={src}
      className={`${styles.image} ${className}`}
      data-image-pending=""
      suppressHydrationWarning
    />
  );
}
