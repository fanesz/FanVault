import { getSubtitleOverlayStyle, type SubtitleStyle } from "../../../../utils/subtitle";

interface SubtitleOverlayProps {
  hasSubtitleTrack: boolean;
  isNativeVideoFullscreen: boolean;
  cueLines: string[];
  subtitleStyle: SubtitleStyle;
  controlsVisible: boolean;
}

export function SubtitleOverlay({
  hasSubtitleTrack,
  isNativeVideoFullscreen,
  cueLines,
  subtitleStyle,
  controlsVisible,
}: SubtitleOverlayProps) {
  if (!hasSubtitleTrack) return null;

  const st = getSubtitleOverlayStyle(subtitleStyle);

  return (
    <>
      {/* Keep native ::cue styled for iOS Safari native fullscreen fallback */}
      <style>{`
        video.fanvault-video::cue {
          color: ${st.color};
          background-color: ${st.backgroundColor};
          text-shadow: ${st.textShadow};
          font-weight: 600;
          line-height: 1.35;
        }
      `}</style>

      {!isNativeVideoFullscreen && cueLines.length > 0 && (
        <div
          style={{
            bottom: `calc(${controlsVisible ? "4.5rem" : "1.15rem"} + ${subtitleStyle.verticalOffset}%)`,
          }}
          className="pointer-events-none absolute inset-x-3 z-10 flex flex-col items-center gap-1 text-center transition-[bottom] duration-200 sm:inset-x-6"
        >
          {cueLines.map((line, idx) => (
            <span
              key={`${idx}:${line}`}
              className="inline-block max-w-[92%] whitespace-pre-line rounded-md font-semibold leading-snug"
              style={{
                fontSize: st.fontSize,
                color: st.color,
                backgroundColor: st.backgroundColor,
                padding: st.padding,
                textShadow: st.textShadow,
                WebkitTextStroke: st.WebkitTextStroke,
              }}
            >
              {line}
            </span>
          ))}
        </div>
      )}
    </>
  );
}
