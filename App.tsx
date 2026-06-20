
import React, { useEffect, useRef, useState } from 'react';
import { City3D } from './services/City3D';
import Controls from './components/Controls';
// InfoPanel removed as requested

const App: React.FC = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const cityRef = useRef<City3D | null>(null);

  // UI State
  const [trafficEnabled, setTrafficEnabled] = useState(false);
  const [trafficDensity, setTrafficDensity] = useState(50);
  const [decoDensity, setDecoDensity] = useState(30);
  const [showControls, setShowControls] = useState(false);

  useEffect(() => {
    if (!containerRef.current) return;

    // Initialize 3D Engine
    cityRef.current = new City3D(containerRef.current);

    // Initial settings
    cityRef.current.setDecorationDensity(decoDensity);
    cityRef.current.setTrafficIntensity(trafficDensity);

    // Event Listeners
    const handleResize = () => {
      if (containerRef.current && cityRef.current) {
        cityRef.current.handleResize(
          containerRef.current.clientWidth,
          containerRef.current.clientHeight
        );
      }
    };

    const handleClick = (e: MouseEvent) => {
      // Prevent clicking through UI elements if they capture the event, 
      // but since UI is absolute positioned and we check targets, this is usually fine.
      // However, we want to avoid drawing road when clicking the controls button.
      if ((e.target as HTMLElement).closest('button') || (e.target as HTMLElement).closest('input')) return;

      if (cityRef.current) {
        cityRef.current.handleClick(e.clientX, e.clientY);
      }
    };

    window.addEventListener('resize', handleResize);
    window.addEventListener('click', handleClick);

    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('click', handleClick);
      cityRef.current?.dispose();
    };
  }, []); // Run once on mount

  // Sync React State with 3D Engine
  const handleTrafficToggle = () => {
    const newVal = !trafficEnabled;
    setTrafficEnabled(newVal);
    cityRef.current?.toggleTraffic(newVal);
  };

  const handleTrafficDensity = (val: number) => {
    setTrafficDensity(val);
    cityRef.current?.setTrafficIntensity(val);
  };

  const handleDecoDensity = (val: number) => {
    setDecoDensity(val);
    cityRef.current?.setDecorationDensity(val);
  };

  const handleClearRoads = () => {
    if (window.confirm('האם למחוק את כל הכבישים?')) {
      cityRef.current?.clearMap();
      setTrafficEnabled(false);
    }
  };

  return (
    <div className="relative w-full h-screen bg-slate-800 overflow-hidden">
      {/* 3D Canvas Container */}
      <div ref={containerRef} className="w-full h-full cursor-crosshair" />

      {/* Controls Toggle Button (Visible when controls are hidden) */}
      {!showControls && (
        <button 
          onClick={() => setShowControls(true)}
          className="absolute top-4 right-4 bg-black/60 backdrop-blur-md text-white p-3 rounded-full shadow-xl border border-white/10 hover:bg-black/80 hover:scale-105 transition-all z-50 group"
          title="בקרת עיר"
        >
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6 group-hover:rotate-90 transition-transform duration-500">
            <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 6h9.75M10.5 6a1.5 1.5 0 1 1-3 0m3 0a1.5 1.5 0 1 0-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-9.75 0h9.75" />
          </svg>
        </button>
      )}

      {/* Controls Panel */}
      {showControls && (
        <Controls
          trafficEnabled={trafficEnabled}
          onTrafficToggle={handleTrafficToggle}
          trafficDensity={trafficDensity}
          onTrafficDensityChange={handleTrafficDensity}
          decoDensity={decoDensity}
          onDecoDensityChange={handleDecoDensity}
          onClearRoads={handleClearRoads}
          onClose={() => setShowControls(false)}
        />
      )}
    </div>
  );
};

export default App;
