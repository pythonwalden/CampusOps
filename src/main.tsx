import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

// 占位入口，T8 会替换为真正的调度台。
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <div>campusops</div>
  </StrictMode>,
);
