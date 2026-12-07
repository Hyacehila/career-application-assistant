const { contextBridge, ipcRenderer }=require('electron');
contextBridge.exposeInMainWorld('desk',{
  reminder:(action,id)=>ipcRenderer.invoke('login-reminder',action,id),
  loginChanged:callback=>ipcRenderer.on('login-list',()=>callback()),
  request:payload=>ipcRenderer.invoke('desk',payload),
  progress:callback=>ipcRenderer.on('progress',(_,event)=>callback(event))
});
