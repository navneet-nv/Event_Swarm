import { frameLoop, QRCanvas, rearCamera } from 'qr/dom.js';
import { useEffect, useRef, useState } from 'react';

function problemOf(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError') {
    return 'The browser may not use the camera. Allow it in the address bar, or find people by name.';
  }
  if (name === 'NotFoundError') return 'This device has no camera. Find people by their name.';
  return 'The camera could not be started. Another program may be using it. Find people by name.';
}

/** The picture of the camera. Tells each text that it reads, many times while a code is in front of it. */
export function Scanner({ onText }: { onText: (text: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const tell = useRef(onText);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    tell.current = onText;
  });
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    let isOver = false;
    let stop = () => {};
    const start = async () => {
      const camera = await rearCamera(element);
      // Somebody left the page while the camera was starting
      if (isOver) return camera.stop();
      const canvas = new QRCanvas();
      let isReading = false;
      const read = async () => {
        // A slow phone needs longer for one picture than until the next one
        if (isReading) return;
        isReading = true;
        try {
          const text = await camera.readFrame(canvas);
          if (!isOver && typeof text === 'string') tell.current(text);
        } finally {
          isReading = false;
        }
      };
      const end = frameLoop(() => void read(), element);
      stop = () => {
        end();
        camera.stop();
      };
    };
    start().catch((error: unknown) => {
      if (!isOver) setProblem(problemOf(error));
    });
    return () => {
      isOver = true;
      stop();
    };
  }, []);
  return (
    <>
      {problem && (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      )}
      <video
        ref={video}
        aria-label="What the camera sees"
        muted
        playsInline
        className={problem ? 'hidden' : 'aspect-square w-full rounded-xl bg-black object-cover'}
      />
    </>
  );
}
