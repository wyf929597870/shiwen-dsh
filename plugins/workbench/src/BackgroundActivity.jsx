import React,{useEffect,useState} from 'react';

export function BackgroundActivity({rpc,t}){
  const [activity,setActivity]=useState(null);
  const [visible,setVisible]=useState(false);
  useEffect(()=>{
    const desktop=window.matchMedia('(min-width: 761px)');
    const update=()=>setVisible(desktop.matches&&!document.hidden);
    update();
    desktop.addEventListener('change',update);
    document.addEventListener('visibilitychange',update);
    return ()=>{
      desktop.removeEventListener('change',update);
      document.removeEventListener('visibilitychange',update);
    };
  },[]);
  useEffect(()=>{
    if(!visible){setActivity(null);return;}
    let live=true,timer;
    async function refresh(){
      let next=null;
      try{next=await rpc('backgroundActivity');}catch{/* Retry on the next poll. */}
      if(live){
        setActivity(next);
        timer=setTimeout(refresh,2000);
      }
    }
    void refresh();
    return ()=>{live=false;clearTimeout(timer);};
  },[visible,rpc]);

  const search={
    indexing:t('正在建立索引','Building index'),
    updating:t('正在更新索引','Updating index'),
    downloading:t('正在下载搜索模型','Downloading search model')
  }[activity?.state];
  const index=activity?.index;
  const progress=activity?.state!=='downloading'&&index?.total>0?` ${index.completed}/${index.total}`:'';
  const exploration={
    history:t('正在整理历史待探索','Finding past exploration questions'),
    incremental:t('正在整理待探索','Finding exploration questions')
  }[activity?.exploration];
  return <div className="sw-bar-activity" role="status">
    {search&&<span title={search+progress}>{search}{progress}</span>}
    {exploration&&<span title={exploration}>{exploration}</span>}
  </div>;
}
