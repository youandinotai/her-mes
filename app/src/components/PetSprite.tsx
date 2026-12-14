import type { Pet, PetMood } from '../pets';

type Props = {
  pet: Pet;
  state?: PetMood;
  size?: number;
  className?: string;
};

function Accessory({ pet }: { pet: Pet }) {
  const { accent, hair2 } = pet;
  switch (pet.accessory) {
    case 'cat':
      return (
        <g>
          <path d="M52 76 46 52l20 12Z" fill={hair2} stroke={accent} strokeWidth="2" strokeLinejoin="round" />
          <path d="M108 76 114 52 94 64Z" fill={hair2} stroke={accent} strokeWidth="2" strokeLinejoin="round" />
          <path d="M51 70 48 59l10 6Z" fill={accent} opacity=".5" />
          <path d="M109 70 112 59l-10 6Z" fill={accent} opacity=".5" />
        </g>
      );
    case 'bunny':
      return (
        <g>
          <ellipse cx="66" cy="52" rx="8" ry="26" fill={hair2} stroke={accent} strokeWidth="2" transform="rotate(-12 66 52)" />
          <ellipse cx="94" cy="52" rx="8" ry="26" fill={hair2} stroke={accent} strokeWidth="2" transform="rotate(12 94 52)" />
          <ellipse cx="66" cy="52" rx="3" ry="17" fill={accent} opacity=".45" transform="rotate(-12 66 52)" />
          <ellipse cx="94" cy="52" rx="3" ry="17" fill={accent} opacity=".45" transform="rotate(12 94 52)" />
        </g>
      );
    case 'horns':
      return (
        <g stroke={accent} strokeWidth="3" strokeLinecap="round">
          <path d="M60 76c-7-8-10-16-8-24M100 76c7-8 10-16 8-24" />
          <path d="M54 60c-3-5-3-9-1-13M106 60c3-5 3-9 1-13" opacity=".6" />
        </g>
      );
    case 'halo':
      return (
        <g>
          <ellipse cx="80" cy="42" rx="30" ry="8" fill="none" stroke={accent} strokeWidth="3.5" opacity=".9" />
          <ellipse cx="80" cy="42" rx="30" ry="8" fill="none" stroke="#fff" strokeWidth="1" opacity=".4" />
        </g>
      );
    case 'headset':
      return (
        <g>
          <path d="M48 92c0-26 14-42 32-42s32 16 32 42" fill="none" stroke={accent} strokeWidth="4" strokeLinecap="round" opacity=".9" />
          <rect x="41" y="90" width="12" height="20" rx="5" fill="#0c0c10" stroke={accent} strokeWidth="2" />
          <rect x="107" y="90" width="12" height="20" rx="5" fill="#0c0c10" stroke={accent} strokeWidth="2" />
          <path d="M108 108c-3 10-10 14-19 15" fill="none" stroke={accent} strokeWidth="2" strokeLinecap="round" opacity=".75" />
          <circle cx="87" cy="123" r="3" fill={accent} />
        </g>
      );
    case 'visor':
      return (
        <g>
          <rect x="54" y="89" width="52" height="13" rx="6" fill={accent} opacity=".2" />
          <rect x="54" y="89" width="52" height="13" rx="6" fill="none" stroke={accent} strokeWidth="2" />
          <path d="M64 95h8M86 95h8" stroke={accent} strokeWidth="2" strokeLinecap="round" />
        </g>
      );
    case 'goggles':
      return (
        <g>
          <circle cx="66" cy="82" r="9" fill="rgba(255,255,255,.08)" stroke={accent} strokeWidth="2.5" />
          <circle cx="94" cy="82" r="9" fill="rgba(255,255,255,.08)" stroke={accent} strokeWidth="2.5" />
          <path d="M75 82h10M48 78l9 3M112 78l-9 3" stroke={accent} strokeWidth="2.5" strokeLinecap="round" />
        </g>
      );
    case 'cap':
      return (
        <g>
          <path d="M48 74c0-22 14-32 32-32s32 10 32 32Z" fill={accent} opacity=".92" />
          <path d="M48 74h68M76 42h8" stroke="#111" strokeWidth="2" opacity=".5" />
          <path d="M112 72c9 1 15 4 17 8h-20Z" fill={accent} opacity=".7" />
        </g>
      );
    case 'shades':
      return (
        <g>
          <rect x="52" y="77" width="24" height="13" rx="4" fill="#08080a" stroke={accent} strokeWidth="2" />
          <rect x="84" y="77" width="24" height="13" rx="4" fill="#08080a" stroke={accent} strokeWidth="2" />
          <path d="M76 82h8M52 80l-6-3M108 80l6-3" stroke={accent} strokeWidth="2" />
          <path d="M57 81h5M89 81h5" stroke={accent} strokeWidth="1.5" opacity=".5" />
        </g>
      );
    default:
      return null;
  }
}

export function PetSprite({ pet, state = 'idle', size = 120, className = '' }: Props) {
  const { hair, hair2, skin, outfit, accent, eyes, shirt } = pet;

  return (
    <svg
      className={`pet-sprite pet-${state} ${className}`}
      width={size}
      height={Math.round(size * 1.32)}
      viewBox="0 0 160 210"
      role="img"
      aria-label={`${pet.name}, the studio mascot`}
    >
      <ellipse className="pet-shadow" cx="80" cy="198" rx="38" ry="7" fill="#000" opacity=".45" />

      <g className="pet-float">
        {pet.hairStyle === 'long' && (
          <path d="M46 88c0-38 15-56 34-56s34 18 34 56v68c-8 5-19 7-34 7s-26-2-34-7Z" fill={hair2} />
        )}
        {pet.hairStyle === 'bob' && (
          <path d="M45 84c0-34 15-50 35-50s35 16 35 50v20c-6 7-18 10-35 10s-29-3-35-10Z" fill={hair2} />
        )}
        {pet.hairStyle === 'pony' && (
          <>
            <path d="M45 84c0-34 15-50 35-50s35 16 35 50v20c-6 7-18 10-35 10s-29-3-35-10Z" fill={hair2} />
            <path d="M108 74c15 5 22 24 20 46-2 20-10 30-19 28-8-2-8-14 1-26 8-11 8-22-4-30Z" fill={hair} />
          </>
        )}
        {pet.hairStyle === 'twin' && (
          <>
            <path d="M45 84c0-34 15-50 35-50s35 16 35 50v20c-6 7-18 10-35 10s-29-3-35-10Z" fill={hair2} />
            <path d="M48 84c-13 4-20 18-18 38 2 17 9 26 17 24 7-2 7-12-1-22-7-9-7-19 2-26Z" fill={hair} />
            <path d="M112 84c13 4 20 18 18 38-2 17-9 26-17 24-7-2-7-12 1-22 7-9 7-19-2-26Z" fill={hair} />
          </>
        )}

        <path d="M52 188c0-26 8-48 28-48s28 22 28 48Z" fill={outfit} stroke="rgba(255,255,255,.12)" strokeWidth="1.5" />
        <path className="pet-arm pet-arm-l" d="M54 154c-7 8-9 18-7 28" fill="none" stroke={outfit} strokeWidth="13" strokeLinecap="round" />
        <path className="pet-arm pet-arm-r" d="M106 154c7 8 9 18 7 28" fill="none" stroke={outfit} strokeWidth="13" strokeLinecap="round" />
        <path d="M54 154c-7 8-9 18-7 28M106 154c7 8 9 18 7 28" fill="none" stroke="rgba(255,255,255,.14)" strokeWidth="1.4" strokeLinecap="round" />
        <text x="80" y="166" textAnchor="middle" fontSize="12" fontWeight="800" fill={accent} fontFamily="ui-sans-serif, system-ui">
          {shirt}
        </text>
        <path d="M70 180h20" stroke={accent} strokeWidth="1.5" opacity=".35" strokeLinecap="round" />

        <rect x="68" y="120" width="24" height="15" rx="7" fill={skin} />
        <ellipse cx="80" cy="92" rx="34" ry="36" fill={skin} />
        <ellipse cx="80" cy="94" rx="34" ry="36" fill="none" stroke="rgba(0,0,0,.12)" strokeWidth="1" />

        <path
          d={
            pet.hairStyle === 'short'
              ? 'M46 84c2-26 16-40 34-40s32 14 34 40c-8-8-17-12-34-12s-26 4-34 12Z'
              : 'M45 86c0-30 15-44 35-44s35 14 35 44c-5-4-8-13-9-20-7 7-18 11-26 11s-19-4-26-11c-1 7-4 16-9 20Z'
          }
          fill={hair}
        />
        <path d="M51 78c4-20 15-30 29-30 13 0 22 6 26 18-7-5-15-7-24-7-12 0-23 7-31 19Z" fill={hair2} opacity=".55" />

        <Accessory pet={pet} />

        <g className="pet-eyes">
          <ellipse cx="66" cy="98" rx="5" ry="6.5" fill="#15151b" />
          <ellipse cx="94" cy="98" rx="5" ry="6.5" fill="#15151b" />
          <circle cx="67.5" cy="96" r="1.8" fill={eyes} />
          <circle cx="95.5" cy="96" r="1.8" fill={eyes} />
        </g>
        <path d="M60 88c3-2 7-2 10 0M90 88c3-2 7-2 10 0" stroke={hair} strokeWidth="2" strokeLinecap="round" opacity=".8" />
        <path d="M79 106h2" stroke="rgba(0,0,0,.25)" strokeWidth="1.5" strokeLinecap="round" />
        <rect className="pet-mouth" x="75" y="112" width="10" height="4" rx="2" fill="#8c4a52" />
        <circle cx="59" cy="110" r="3" fill="#e88794" opacity=".25" />
        <circle cx="101" cy="110" r="3" fill="#e88794" opacity=".25" />

        <g className="pet-laptop">
          <rect x="49" y="160" width="62" height="7" rx="2.5" fill="#2a2a31" stroke={accent} strokeWidth="1" />
          <rect x="55" y="138" width="50" height="25" rx="3" fill="#0b0b0f" stroke={accent} strokeWidth="1.4" />
          <path d="M62 146h15M62 151h24" stroke={accent} strokeWidth="1.3" opacity=".7" strokeLinecap="round" />
          <path d="M101 142v14" stroke={accent} strokeWidth="1" opacity=".4" />
        </g>

        <circle cx="80" cy="130" r="2" fill={accent} opacity=".55" />
      </g>
    </svg>
  );
}
