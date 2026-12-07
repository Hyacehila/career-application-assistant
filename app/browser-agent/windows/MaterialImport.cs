using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

internal static class MaterialImport {
    static readonly Dictionary<string,string> AttachmentLabels=new Dictionary<string,string>{{"简历附件","resume"},{"证件照附件","photo"},{"成绩单","transcript"},{"英文简历","englishResume"}};
    static readonly HashSet<string> Sections=new HashSet<string>{"基本信息","个人信息","个人概述","投递补充信息","求职意向","技能","教育经历","实习经历","工作经历","项目经历","竞赛获奖","证书","语言能力","校园 / 社会经历","游戏经历","论文与研究成果","作品信息","附件与外链资料"};
    static readonly Dictionary<string,string> Aliases=new Dictionary<string,string>{
        {"中文姓名","姓名"},{"手机号","手机号码"},{"联系电话","手机号码"},{"邮箱","电子邮箱"},
        {"当前所在地/现居地","现居地"},{"个人简介","自我介绍"},{"期望工作城市","意向城市"}};
    internal static Dictionary<string,string> Read(string file,string[] labels,string[] keys){
        if(!String.Equals(Path.GetExtension(file),".md",StringComparison.OrdinalIgnoreCase) || new FileInfo(file).Length>2000000)
            throw new InvalidDataException("请选择 2 MB 以内的 UTF-8 Markdown 资料文件。");
        var map=new Dictionary<string,string>();int entry=0;string section="";
        foreach(string line in File.ReadAllLines(file,new UTF8Encoding(false,true))){
            if(line.StartsWith("## ")){section=line.Substring(3).Trim();entry=0;continue;}
            if(!Sections.Contains(section))continue;
            if(line.StartsWith("### ")){entry++;continue;}
            var field=Regex.Match(line,@"^\s*[-*]\s+([^：:]+)[：:]\s*(.+?)\s*$");
            if(!field.Success)continue;
            string label=field.Groups[1].Value.Trim(),value=field.Groups[2].Value.Trim();
            if(value.Contains("<")||value.Contains(">"))continue;
            if(section=="附件与外链资料"){
                string attachmentKey;if(!AttachmentLabels.TryGetValue(label,out attachmentKey))continue;
                if(value=="无" && attachmentKey!="resume")continue;
                string parent=Path.GetDirectoryName(Path.GetFullPath(file));
                string attachment=Path.GetFullPath(Path.Combine(parent,value));
                if(Path.IsPathRooted(value) || !attachment.StartsWith(parent+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase) || (attachmentKey=="resume" && !File.Exists(attachment)))
                    throw new InvalidDataException("请在所选资料目录中核对简历附件的相对路径。");
                if(map.ContainsKey(attachmentKey) && map[attachmentKey]!=attachment)throw new InvalidDataException("同一类别有多份附件，请先核对资料文件。");
                map[attachmentKey]=attachment;continue;
            }
            string alias;if(Aliases.TryGetValue(label,out alias))label=alias;
            string key="label:"+label;
            int i=Array.IndexOf(labels,label);
            if(entry>0)key="label:"+section+"["+entry+"]."+label;
            else if(i>=0)key=keys[i];
            string existing;
            if(map.TryGetValue(key,out existing) && existing!=value)throw new InvalidDataException("资料中有同名字段且内容不同，请区分条目后导入。");
            map[key]=value;
        }
        if(map.Count==0)throw new InvalidDataException("此文件没有可导入的明确资料。支持二级分类标题和“字段：值”列表。");
        return map;
    }
}
