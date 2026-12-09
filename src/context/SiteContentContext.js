import { createContext, useContext } from 'react';

export const SiteContentContext = createContext();
export const useSiteContent = () => useContext(SiteContentContext);
