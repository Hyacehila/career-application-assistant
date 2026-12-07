using System;
using System.IO;
using System.Runtime.InteropServices;

// Update the existing Explorer icon groups in a newly staged, unsigned executable.
public static class DesktopIcon {
    delegate bool ResourceName(IntPtr module, IntPtr type, IntPtr name, IntPtr data);
    [DllImport("kernel32",CharSet=CharSet.Unicode)] static extern IntPtr LoadLibraryEx(string file,IntPtr reserved,uint flags);
    [DllImport("kernel32")] static extern bool FreeLibrary(IntPtr module);
    [DllImport("kernel32",CharSet=CharSet.Unicode)] static extern bool EnumResourceNames(IntPtr module,IntPtr type,ResourceName visit,IntPtr data);
    [DllImport("kernel32",CharSet=CharSet.Unicode)] static extern IntPtr BeginUpdateResource(string file,bool discard);
    [DllImport("kernel32",CharSet=CharSet.Unicode)] static extern bool UpdateResource(IntPtr update,IntPtr type,IntPtr name,ushort language,byte[] bytes,uint size);
    [DllImport("kernel32",CharSet=CharSet.Unicode)] static extern bool EndUpdateResource(IntPtr update,bool discard);
    public static void Apply(string exe,string ico){
        byte[] icon=File.ReadAllBytes(ico);
        var png=new byte[icon.Length-22];Array.Copy(icon,22,png,0,png.Length);
        var group=new byte[20];Array.Copy(icon,group,18);group[18]=245;group[19]=1;
        var ids=new System.Collections.Generic.List<IntPtr>();
        IntPtr module=LoadLibraryEx(exe,IntPtr.Zero,2);
        if(module==IntPtr.Zero)throw new IOException("Cannot read staged Electron resources.");
        try{EnumResourceNames(module,(IntPtr)14,delegate(IntPtr m,IntPtr t,IntPtr name,IntPtr data){
            if(((ulong)name.ToInt64()>>16)==0)ids.Add(name);return true;
        },IntPtr.Zero);}finally{FreeLibrary(module);}
        if(ids.Count==0)ids.Add((IntPtr)1);
        IntPtr update=BeginUpdateResource(exe,false);
        if(update==IntPtr.Zero)throw new IOException("Cannot update staged icon.");
        bool ok=false;
        try{
            if(!UpdateResource(update,(IntPtr)3,(IntPtr)501,1033,png,(uint)png.Length))throw new IOException("Icon update failed.");
            foreach(var id in ids)if(!UpdateResource(update,(IntPtr)14,id,1033,group,(uint)group.Length))throw new IOException("Icon group update failed.");
            ok=true;
        }finally{if(!EndUpdateResource(update,!ok) && ok)throw new IOException("Icon write failed.");}
    }
}
