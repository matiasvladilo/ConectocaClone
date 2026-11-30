/// <reference types="vite/client" />

// Sin esta referencia, `import.meta.env` no existe para TypeScript y las
// lecturas de VITE_* daban error TS2339 ("Property 'env' does not exist on
// type 'ImportMeta'") en utils/supabase/info.tsx y ComplaintsPanel.tsx.
