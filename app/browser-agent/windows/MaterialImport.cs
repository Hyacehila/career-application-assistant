using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

internal static class MaterialImport {
    static readonly Dictionary<string,string> Fields = new Dictionary<string,string> {
        {"姓名","name"}, {"手机号码","phone"}, {"电子邮箱","email"}, {"意向城市","city"},
        {"现居地","location"}, {"学校名称","school"}, {"最高学历","degree"}, {"专业","major"},
        {"教育经历","education"}, {"实习经历","experience"}, {"项目经历","projects"},
        {"自我介绍","summary"}, {"可到岗日期","available"}
    };
    static readonly Dictionary<string,string> AttachmentLabels=new Dictionary<string,string>{{"简历附件","resume"},{"证件照附件","photo"},{"成绩单","transcript"},{"英文简历","englishResume"}};
    static readonly HashSet<string> LinkLabels=new HashSet<string>{"作品集链接","GitHub","个人主页","论文链接","技术博客","代码仓库地址"};
    static readonly HashSet<string> Sections=new HashSet<string>{"基本信息","个人信息","个人概述","投递补充信息","求职意向","求职目标信息","技能","教育经历","实习经历","工作经历","项目经历","竞赛获奖","证书","语言能力","校园 / 社会经历","游戏经历","论文与研究成果","作品信息","附件与外链资料"};
    static readonly Dictionary<string,string> Aliases=new Dictionary<string,string>{
        {"中文姓名","姓名"},{"手机","手机号码"},{"手机号","手机号码"},{"联系电话","手机号码"},{"邮箱","电子邮箱"},
        {"当前所在地/现居地","现居地"},{"个人简介","自我介绍"},{"期望工作城市","意向城市"}};
    static bool Placeholder(string value){
        // Comparison operators and generic types in project descriptions
        // are content. Template fields use paired angle brackets.
        return Regex.IsMatch(value,@"(?m)^\s*<[^<>\r\n]+>\s*$|<(?:[\u3400-\u9fff]|YYYY)[^<>\r\n]*>|(?:^|\s)<[A-Za-z][\w /-]{0,199}>");
    }
    static bool CustomFact(string label){
        return Regex.IsMatch(label,@"^[\p{L}][\p{L}\p{N}\p{M} （）()、，,？?./-]{1,79}$") &&
            !AttachmentLabels.ContainsKey(label) && !LinkLabels.Contains(label) &&
            !Regex.IsMatch(label,@"授权|声明|确认|承诺|同意|协议|调查|隐私|条款|背景核查|订阅|密码|验证码|登录|附件|上传|简历文件|字段名称|字段值|consent|confirm|agreement|declaration|privacy|password|verification|captcha|upload",RegexOptions.IgnoreCase);
    }
    internal static Dictionary<string,string> Read(string file){
        if(!String.Equals(Path.GetExtension(file),".md",StringComparison.OrdinalIgnoreCase) || new FileInfo(file).Length>2000000)
            throw new InvalidDataException("请选择 2 MB 以内的 UTF-8 Markdown 资料文件。");
        var map=new Dictionary<string,string>();int entry=0;string section="",customName=null;
        string[] lines=File.ReadAllLines(file,new UTF8Encoding(false,true));
        for(int lineNumber=0;lineNumber<lines.Length;lineNumber++){
            string line=lines[lineNumber];
            if(line.StartsWith("## ")){section=line.Substring(3).Trim();entry=0;customName=null;continue;}
            bool custom=section=="自定义补充区";
            if(!Sections.Contains(section) && !custom)continue;
            if(line.StartsWith("### ")){if(!custom)entry++;customName=null;continue;}
            var field=Regex.Match(line,@"^([ \t]*)[-*]\s+([^：:]+)[：:]\s*(.*?)\s*$");
            if(!field.Success)continue;
            string label=field.Groups[2].Value.Trim(),value=field.Groups[3].Value.Trim();
            if(section!="附件与外链资料"){
                var contents=new List<string>{value};
                int indent=field.Groups[1].Length;
                int check=lineNumber+1;
                while(check<lines.Length){
                    string candidate=lines[check];
                    if(String.IsNullOrWhiteSpace(candidate)){check++;continue;}
                    if(candidate.Length-candidate.TrimStart(' ','\t').Length<=indent)break;
                    if(check>lineNumber+1)contents.Add("");
                    contents.Add(candidate.Trim());
                    lineNumber=check++;
                }
                value=String.Join("\n",contents).Trim();
            }
            if(custom){
                string preceding=customName;
                customName=null;
                if(label=="字段名称" && CustomFact(value)){customName=value;continue;}
                if(label!="字段值" || preceding==null)continue;
                label=preceding;
            }
            if(value.Length==0 || Placeholder(value) || Placeholder(label))continue;
            if(section=="附件与外链资料"){
                if(value.Contains("<") || value.Contains(">"))continue;
                if(LinkLabels.Contains(label)){
                    Uri link;
                    if(value=="无")continue;
                    if(!Uri.TryCreate(value,UriKind.Absolute,out link) || link.Scheme!=Uri.UriSchemeHttps || !String.IsNullOrEmpty(link.UserInfo))continue;
                    string linkKey="label:"+label;
                    if(map.ContainsKey(linkKey) && map[linkKey]!=value)throw new InvalidDataException("同名外链的内容不同，请先核对。");
                    map[linkKey]=value;continue;
                }
                string attachmentKey;if(!AttachmentLabels.TryGetValue(label,out attachmentKey))continue;
                if(value=="无" && attachmentKey!="resume")continue;
                string parent=Path.GetDirectoryName(Path.GetFullPath(file));
                string attachment=Path.GetFullPath(Path.Combine(parent,value));
                if(Path.IsPathRooted(value) || !attachment.StartsWith(parent+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase) || (attachmentKey=="resume" && !File.Exists(attachment)))
                    throw new InvalidDataException("请在所选资料目录中核对简历附件的相对路径。");
                if(map.ContainsKey(attachmentKey) && map[attachmentKey]!=attachment)throw new InvalidDataException("同一类别有多份附件，请先核对资料文件。");
                map[attachmentKey]=attachment;continue;
            }
            // Only the attachment section declares files eligible for upload.
            if(AttachmentLabels.ContainsKey(label))continue;
            string alias;if(Aliases.TryGetValue(label,out alias))label=alias;
            string key;
            if(entry>0)key="label:"+section+"["+entry+"]."+label;
            else if(!Fields.TryGetValue(label,out key))
                key="label:"+label;
            string existing;
            if(map.TryGetValue(key,out existing) && existing!=value)throw new InvalidDataException("资料中有同名字段且内容不同，请区分条目后导入。");
            map[key]=value;
        }
        if(map.Count==0)throw new InvalidDataException("此文件没有可导入的明确资料。支持二级分类标题和“字段：值”列表。");
        return map;
    }
}
