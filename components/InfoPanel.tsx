import React from 'react';

const InfoPanel: React.FC = () => {
  return (
    <div className="absolute top-4 left-4 bg-black/60 backdrop-blur-md rounded-xl p-5 max-w-md text-white shadow-xl border border-white/10 text-right dir-rtl font-sans text-sm leading-relaxed pointer-events-none select-none">
      <h1 className="text-xl font-bold text-blue-300 mb-3">כביש אוטומטי על גריד v33</h1>
      <ul className="list-disc list-inside space-y-1 text-gray-200">
        <li>לחיצה על משבצת בונה/הורסת כביש.</li>
        <li>כבישים מתחברים אוטומטית ויוצרים צמתים.</li>
        <li>רמזורים ומעברי חצייה נוצרים בצמתים פעילים.</li>
        <li>כלי רכב (אוטו, משאית, אוטובוס) נוסעים בימין.</li>
        <li>לוגיקת רמזורים: רכבים עוצרים באדום לפני הקו.</li>
        <li>גרירת עכבר לסיבוב המצלמה, גלגלת לזום.</li>
      </ul>
    </div>
  );
};

export default InfoPanel;