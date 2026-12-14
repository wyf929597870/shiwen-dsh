import {BookIcon} from './reading/ReadingNotesPage.jsx';
import React,{useSyncExternalStore} from 'react';

const paths={
 chat:'M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9H13a8.5 8.5 0 0 1 8 8v.5Z',
 collections:'m4 5 6 0 2 2h8v12H4Z',
 global:'M16 16l5 5M18 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
 library:'m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5',
 articles:'m16 3 5 5-12 12-6 1 1-6L16 3Zm-2 2 5 5',
 plans:'M5 22V3m0 1h14l-3 5 3 5H5',
 review:'M12 8v4l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z'
};
export function MobileNav({locale,layout}){
 const language=useSyncExternalStore(fn=>locale.subscribe(fn),()=>locale.getSnapshot().active);
 const active=useSyncExternalStore(fn=>layout.panelInfo.subscribe(fn),()=>layout.panelInfo.getSnapshot().activePanelId);
 const zh=String(language).startsWith('zh');
 return <nav className="sw-mobile-nav" aria-label={zh?'主导航':'Main navigation'}>
  {[[null,'chat','对话','Chat'],['shiwen-library','library','记录','Records'],['shiwen-reading','reading','读书','Reading'],['shiwen-collections','collections','收藏','Collections'],['shiwen-articles','articles','创作','Writing'],['shiwen-global','global','搜索','Search'],['shiwen-plans','plans','计划','Plans'],['shiwen-review','review','回顾','Review']].map(([id,icon,cn,en])=><button key={icon} type="button" aria-current={active===id?'page':undefined} onClick={()=>layout.selectPanel(id)}>{icon==='reading'?<BookIcon/>:<svg viewBox="0 0 24 24" aria-hidden="true"><path d={paths[icon]}/></svg>}<span>{zh?cn:en}</span></button>)}
 </nav>;
}
