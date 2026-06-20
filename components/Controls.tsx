
import React from 'react';

interface ControlsProps {
  onTrafficToggle: () => void;
  trafficEnabled: boolean;
  onTrafficDensityChange: (val: number) => void;
  trafficDensity: number;
  onDecoDensityChange: (val: number) => void;
  decoDensity: number;
  onClearRoads: () => void;
  onClose: () => void;
}

const Controls: React.FC<ControlsProps> = ({
  onTrafficToggle,
  trafficEnabled,
  onTrafficDensityChange,
  trafficDensity,
  onDecoDensityChange,
  decoDensity,
  onClearRoads,
  onClose
}) => {
  return (
    <div className="absolute top-4 right-4 bg-black/60 backdrop-blur-md rounded-xl p-4 w-72 text-white shadow-xl border border-white/10 flex flex-col gap-4 dir-rtl text-right animate-in fade-in slide-in-from-top-5 duration-300">
      <div className="flex justify-between items-center border-b border-white/20 pb-2">
        <h2 className="text-lg font-bold text-blue-300">
          בקרת עיר
        </h2>
        <button 
          onClick={onClose}
          className="text-white/60 hover:text-white transition-colors p-1 rounded-full hover:bg-white/10"
          aria-label="סגור"
        >
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Decorations */}
      <div className="flex flex-col gap-2">
        <label className="text-xs font-semibold text-gray-300 flex justify-between">
          <span>תדירות אלמנטים</span>
          <span className="text-blue-200">{decoDensity}%</span>
        </label>
        <input
          type="range"
          min="0"
          max="100"
          value={decoDensity}
          onChange={(e) => onDecoDensityChange(parseInt(e.target.value))}
          className="w-full h-2 bg-gray-600 rounded-lg appearance-none cursor-pointer accent-blue-500"
        />
      </div>

      <div className="h-px bg-white/20 my-1" />

      {/* Traffic */}
      <div className="flex flex-col gap-3">
        <button
          onClick={onTrafficToggle}
          className={`w-full py-2 rounded-lg font-bold transition-all duration-300 shadow-lg ${
            trafficEnabled
              ? 'bg-red-500/80 hover:bg-red-600'
              : 'bg-green-500/80 hover:bg-green-600'
          }`}
        >
          {trafficEnabled ? 'עצור תחבורה' : 'הפעל תחבורה'}
        </button>

        <div className={`flex flex-col gap-2 transition-opacity duration-300 ${trafficEnabled ? 'opacity-100' : 'opacity-50 pointer-events-none'}`}>
          <label className="text-xs font-semibold text-gray-300 flex justify-between">
            <span>עומס תנועה</span>
            <span className="text-blue-200">{trafficDensity}%</span>
          </label>
          <input
            type="range"
            min="0"
            max="100"
            value={trafficDensity}
            onChange={(e) => onTrafficDensityChange(parseInt(e.target.value))}
            className="w-full h-2 bg-gray-600 rounded-lg appearance-none cursor-pointer accent-green-500"
          />
        </div>
      </div>

      <div className="h-px bg-white/20 my-1" />

      {/* Actions */}
      <button
        onClick={onClearRoads}
        className="w-full py-2 rounded-lg font-bold bg-gray-700 hover:bg-red-600/80 transition-colors shadow-md text-gray-200 hover:text-white text-sm"
      >
        מחק כבישים
      </button>
    </div>
  );
};

export default Controls;
