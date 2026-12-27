import { Camera, Images } from 'lucide-react'

const CHOICES = [
  { label: 'Camera', icon: Camera, capture: 'environment' as const },
  { label: 'Gallery', icon: Images, capture: undefined },
]

export function PictureButtons({ onPick, disabled }: { onPick: (file: File) => void; disabled?: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      {CHOICES.map(({ label, icon: Icon, capture }) => (
        <label
          key={label}
          className={`flex cursor-pointer flex-col items-center gap-1.5 rounded-2xl border-2 border-dashed border-white/20 py-4 text-base font-bold text-slate-300 focus-within:border-white ${disabled ? 'pointer-events-none opacity-40' : ''}`}
        >
          <Icon size={34} /> {label}
          <input
            type="file"
            accept="image/*"
            capture={capture}
            disabled={disabled}
            className="sr-only"
            onChange={(e) => {
              if (e.target.files?.[0]) onPick(e.target.files[0])
              e.target.value = ''
            }}
          />
        </label>
      ))}
    </div>
  )
}
