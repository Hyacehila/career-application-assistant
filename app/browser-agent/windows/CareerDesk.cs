using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal sealed class CareerDesk : Form {
    readonly string home;
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly ComboBox version = new ComboBox();
    readonly DataGridView facts = new DataGridView();
    readonly TextBox address = new TextBox();
    readonly Label state = new Label();
    readonly Button open = new Button(), retry = new Button(), end = new Button();
    readonly FlowLayoutPanel toolbar = new FlowLayoutPanel();
    Process worker;
    bool fileSession;
    int loaded = -1;
    static readonly string[] Keys = {"name","phone","email","city","location","school","degree","major","education","experience","projects","summary","available","resume","photo","transcript","englishResume"};
    static readonly string[] Labels = {"姓名","手机号码","电子邮箱","意向城市","现居地","学校名称","最高学历","专业","教育经历","实习经历","项目经历","自我介绍","可到岗日期","简历附件","证件照附件","成绩单","英文简历"};
    static readonly Encoding Utf8 = new UTF8Encoding(false);
    [STAThread] static void Main(string[] args) {
        if(args.Length==1 && args[0]=="--profile-request"){
            HandleProfileRequest();
            return;
        }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        if(args.Length==3 && args[0]=="--apply"){
            var window=new CareerDesk(null);
            window.Shown+=delegate{window.Attempt(delegate{
                window.DisplayValues(MaterialImport.Read(Path.GetFullPath(args[2]),Labels,Keys));
                window.address.Text=args[1];window.Open();
            });};
            Application.Run(window);
        } else Application.Run(new CareerDesk());
    }
    static void HandleProfileRequest(){
        using(var output=new StreamWriter(Console.OpenStandardOutput(),Utf8)){
            try{
                var serializer=new JavaScriptSerializer{MaxJsonLength=4000000};
                Dictionary<string,object> command;
                using(var input=new StreamReader(Console.OpenStandardInput(),Utf8))
                    command=serializer.Deserialize<Dictionary<string,object>>(input.ReadToEnd());
                string action=Convert.ToString(command["action"]);
                int slot=Convert.ToInt32(command["slot"]);
                if(slot<0 || slot>1)throw new InvalidDataException("资料版本无效。");
                string directory=Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA") ?? Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"CareerDesk");
                string file=Path.Combine(directory,"profile-"+slot+".bin");
                if(action=="loadModels" || action=="saveModels"){
                    file=Path.Combine(directory,"models.bin");
                    action=action=="loadModels"?"load":"save";
                }
                var values=new Dictionary<string,string>();
                if(action=="import")values=MaterialImport.Read(Convert.ToString(command["file"]),Labels,Keys);
                else if(action=="load" && File.Exists(file))
                    values=serializer.Deserialize<Dictionary<string,string>>(Utf8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(file),null,DataProtectionScope.CurrentUser)));
                else if(action=="save"){
                    values=serializer.ConvertToType<Dictionary<string,string>>(command["values"]);
                    WriteEncrypted(file,Utf8.GetBytes(serializer.Serialize(values)));
                }else if(action!="load")throw new InvalidDataException("资料操作无效。");
                output.Write(serializer.Serialize(new {ok=true,values=values}));
            }catch(Exception e){output.Write(new JavaScriptSerializer().Serialize(new {ok=false,error=e is InvalidDataException?e.Message:"无法读写本机资料。"}));}
        }
    }
    static Button ActionButton(string label, EventHandler click) {
        var button=new Button {Text=label,AutoSize=true,Height=36};
        button.Click+=click;return button;
    }
    CareerDesk() : this(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"CareerDesk")) {}
    internal CareerDesk(string profileDirectory) {
        home=profileDirectory;
        fileSession=home==null;
        Text="求职资料与申请";MinimumSize=new Size(760,600);Size=new Size(900,760);
        StartPosition=FormStartPosition.CenterScreen;Font=new Font("Microsoft YaHei UI",10);
        var layout=new TableLayoutPanel {Dock=DockStyle.Fill,Padding=new Padding(16),RowCount=6,ColumnCount=1};
        foreach(var size in new int[]{48,0,32,40,46,64}) layout.RowStyles.Add(size==0?new RowStyle(SizeType.Percent,100):new RowStyle(SizeType.Absolute,size));
        Controls.Add(layout);
        toolbar.Dock=DockStyle.Fill;
        version.DropDownStyle=ComboBoxStyle.DropDownList;version.Width=210;
        version.Items.AddRange(new object[]{"AI / Agent 方向","央企科技 / 金融科技方向"});
        toolbar.Controls.Add(version);
        toolbar.Controls.Add(ActionButton("保存资料",delegate { Attempt(SaveProfile); }));
        toolbar.Controls.Add(ActionButton("导入资料",delegate {Attempt(ImportProfile);}));
        toolbar.Controls.Add(ActionButton("选择简历附件",delegate {
            using(var d=new OpenFileDialog {Filter="简历文件|*.pdf;*.docx;*.doc|所有文件|*.*"})
                if(d.ShowDialog(this)==DialogResult.OK) facts.Rows[Array.IndexOf(Keys,"resume")].Cells[1].Value=d.FileName;
        }));
        layout.Controls.Add(toolbar);
        facts.Dock=DockStyle.Fill;facts.AutoSizeColumnsMode=DataGridViewAutoSizeColumnsMode.Fill;
        facts.RowHeadersVisible=false;facts.AllowUserToDeleteRows=false;facts.AllowUserToOrderColumns=false;
        facts.Columns.Add("field","资料字段");facts.Columns.Add("value","本版本的资料值");
        foreach(DataGridViewColumn column in facts.Columns) column.SortMode=DataGridViewColumnSortMode.NotSortable;
        facts.Columns[0].FillWeight=35;facts.Columns[1].FillWeight=65;
        layout.Controls.Add(facts);
        layout.Controls.Add(new Label {Text="招聘申请页面链接",AutoSize=true,Anchor=AnchorStyles.Left});
        address.Dock=DockStyle.Fill;layout.Controls.Add(address);
        var actions=new FlowLayoutPanel {Dock=DockStyle.Fill};
        open.Text="打开 Chrome 并填写";retry.Text="继续填写当前页";end.Text="结束会话";
        foreach(var button in new[]{open,retry,end}){button.AutoSize=true;actions.Controls.Add(button);}
        open.Click+=delegate {Attempt(Open);};retry.Click+=delegate {Attempt(delegate{
            SaveProfile();Send(new {action="retry",profile=Values()});facts.Enabled=false;
        });};
        end.Click+=delegate {Attempt(delegate{Send(new {action="close"});});};
        layout.Controls.Add(actions);state.Dock=DockStyle.Fill;layout.Controls.Add(state);
        version.SelectedIndexChanged+=delegate {
            int next=version.SelectedIndex;
            if(next==loaded)return;
            try {if(loaded>=0)SaveProfile();LoadProfile(next);}
            catch {version.SelectedIndex=loaded;state.Text="资料读取或保存失败，请检查本机资料目录。";}
        };
        if(fileSession){toolbar.Visible=false;Text="求职资料与申请 · 单份文件会话";}
        else version.SelectedIndex=0;
        Toggle(false);
        FormClosing+=delegate(object sender,FormClosingEventArgs e){
            try {if(loaded>=0)SaveProfile();if(worker!=null&&!worker.HasExited)worker.StandardInput.Close();}
            catch {e.Cancel=true;state.Text="保存失败，请检查资料目录后再关闭。";}
        };
    }
    void Attempt(Action action) {
        try {action();} catch(InvalidDataException ex){state.Text=ex.Message;}
        catch {state.Text="操作失败，请检查资料目录和程序文件。";}
    }
    string ProfilePath(int index){return Path.Combine(home,"profile-"+index+".bin");}
    Dictionary<string,string> Values(){
        facts.EndEdit();var values=new Dictionary<string,string>();
        foreach(DataGridViewRow row in facts.Rows){
            if(row.IsNewRow)continue;
            var label=Convert.ToString(row.Cells[0].Value).Trim();
            var value=Convert.ToString(row.Cells[1].Value).Trim();
            if(value.Length==0)continue;
            string key=row.Index<Keys.Length?Keys[row.Index]:"label:"+label;
            if(label.Length==0||values.ContainsKey(key))throw new InvalidDataException("请补全字段名，并合并同名字段。");
            values.Add(key,value);
        }
        return values;
    }
    void SaveProfile(){
        if(fileSession)return;
        if(loaded<0)throw new InvalidDataException("请先选择可用的资料版本。");
        WriteEncrypted(ProfilePath(loaded),Utf8.GetBytes(json.Serialize(Values())));
        state.Text="当前版本的资料已保存。";
    }
    static void WriteEncrypted(string dest,byte[] data){
        var bytes=ProtectedData.Protect(data,null,DataProtectionScope.CurrentUser);
        Directory.CreateDirectory(Path.GetDirectoryName(dest));string tmp=dest+"."+Guid.NewGuid()+".tmp";
        try{File.WriteAllBytes(tmp,bytes);if(File.Exists(dest))File.Replace(tmp,dest,null);else File.Move(tmp,dest);}
        finally {if(File.Exists(tmp))File.Delete(tmp);}
    }
    void LoadProfile(int index){
        var values=new Dictionary<string,string>();
        if(File.Exists(ProfilePath(index)))values=json.Deserialize<Dictionary<string,string>>(Utf8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(ProfilePath(index)),null,DataProtectionScope.CurrentUser)));
        DisplayValues(values);
        loaded=index;state.Text="可在最后一行添加其他字段。资料仅保存在本机。";
    }
    void DisplayValues(Dictionary<string,string> values){
        facts.Rows.Clear();
        for(int i=0;i<Keys.Length;i++){
            string value;values.TryGetValue(Keys[i],out value);int row=facts.Rows.Add(Labels[i],value);
            facts.Rows[row].Cells[0].ReadOnly=true;
        }
        foreach(var kv in values)if(kv.Key.StartsWith("label:"))facts.Rows.Add(kv.Key.Substring(6),kv.Value);
    }
    void ImportProfile(){
        using(var dialog=new OpenFileDialog {Filter="Markdown 资料文件|*.md",Title="选择本次使用的一份资料"}){
            if(dialog.ShowDialog(this)!=DialogResult.OK)return;
            var values=MaterialImport.Read(dialog.FileName,Labels,Keys);
            if(MessageBox.Show(this,"将把 "+values.Count+" 个资料字段导入当前版本，替换此版本的现有内容。继续？",
                Convert.ToString(version.SelectedItem),MessageBoxButtons.YesNo)!=DialogResult.Yes)return;
            DisplayValues(values);SaveProfile();
            state.Text="资料已导入当前版本，请核对字段和经历。";
        }
    }
    void Toggle(bool active){open.Enabled=!active;retry.Enabled=end.Enabled=active;toolbar.Enabled=facts.Enabled=address.Enabled=!active;}
    void Send(object command){
        if(worker==null)return;
        byte[] bytes=Utf8.GetBytes(json.Serialize(command)+"\n");
        worker.StandardInput.BaseStream.Write(bytes,0,bytes.Length);
        worker.StandardInput.BaseStream.Flush();
    }
    void Open(){
        Uri url;if(!Uri.TryCreate(address.Text.Trim(),UriKind.Absolute,out url)||url.Scheme!="https"||url.UserInfo!="")throw new InvalidDataException("请输入完整的 HTTPS 招聘申请链接。");
        var values=Values();if(values.Count==0)throw new InvalidDataException("请先填写本次使用的资料。");
        SaveProfile();
        string dir=AppDomain.CurrentDomain.BaseDirectory;
        var start=new ProcessStartInfo(Path.Combine(dir,"runtime","node.exe"),"windows/session.mjs"){
            WorkingDirectory=dir,UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
            StandardOutputEncoding=Utf8,StandardErrorEncoding=Utf8};
        var child=new Process {StartInfo=start,EnableRaisingEvents=true};
        child.OutputDataReceived+=delegate(object s,DataReceivedEventArgs e){if(e.Data!=null)OnUI(delegate{if(worker==child)ShowEvent(e.Data);});};
        child.Exited+=delegate{OnUI(delegate{if(worker==child){worker=null;Toggle(false);if(state.Text=="正在打开 Chrome…")state.Text="启动失败，请检查程序是否完整。";}child.Dispose();});};
        if(!child.Start())throw new InvalidDataException("无法启动浏览器执行器。");
        worker=child;Toggle(true);state.Text="正在打开 Chrome…";
        child.BeginOutputReadLine();child.BeginErrorReadLine();
        // Windows console encodings may differ. Use the stream directly for UTF-8 IPC.
        Send(new {action="open",url=url.AbsoluteUri,profile=values});
    }
    void OnUI(Action callback){if(!IsDisposed&&IsHandleCreated)try{BeginInvoke(callback);}catch(InvalidOperationException){}}
    void ShowEvent(string line){
        var data=json.Deserialize<Dictionary<string,object>>(line);string status=Convert.ToString(data["status"]);
        if(status=="opening")state.Text="Chrome 已打开。";
        if(status=="waiting")state.Text="正在识别申请入口和表单。"+Convert.ToString(data["info"]);
        if(status=="entering")state.Text="正在从职位详情进入申请草稿。";
        if(status=="login_required")state.Text="招聘网站要求验证身份。请在本窗口完成登录，软件会继续识别申请表。";
        if(status=="review")state.Text="字段已核对。请在 Chrome 中人工复核并决定是否提交。";
        if(status=="needs_review"){
            facts.Enabled=true;
            object missing;
            if(data.TryGetValue("missingLabels",out missing)){
                var currentLabels=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach(DataGridViewRow row in facts.Rows)currentLabels.Add(Convert.ToString(row.Cells[0].Value).Trim());
                foreach(string label in (System.Collections.IEnumerable)missing)
                    if(currentLabels.Add(label))facts.Rows.Add(label,"");
            }
            var reasons=new List<string>();
            foreach(var item in (System.Collections.IEnumerable)data["reasons"]){
                switch(Convert.ToString(item)){
                    case "NEXT_STEP_REVIEW":reasons.Add("请核对当前步骤及下一项操作的含义");break;
                    case "ATTACHMENT_REVIEW":reasons.Add("核对简历附件和上传结果");break;
                    case "DRAFT_REVIEW":reasons.Add("核对草稿保存状态");break;
                    case "AMBIGUOUS_FIELD":reasons.Add("存在重名字段");break;
                    case "RECORD_LAYOUT_REVIEW":reasons.Add("核对经历分组");break;
                    case "EMBEDDED_FORM_REVIEW":reasons.Add("核对跨站嵌入的表单");break;
                    default:if(!reasons.Contains("补充缺失资料或核对页面控件"))reasons.Add("补充缺失资料或核对页面控件");break;
                }
            }
            state.Text=String.Join("；",reasons)+"。可在当前版本补充资料后继续。";
        }
        if(status=="stopped"){
            facts.Enabled=true;
            var explanations=new Dictionary<string,string>{
                {"CHROME_MISSING","未找到 Google Chrome。请先安装 Chrome。"},
                {"PAGE_CHANGED","页面已变化。请核对申请链接和岗位后再继续。"},
                {"ENTRY_REVIEW","已尝试打开申请表，未能核实入口的结果。请检查浏览器当前画面。"},
                {"PROFILE_CHANGED","已使用的资料事实发生变化。请恢复原值，或结束会话后重新开始。"},
                {"SENSITIVE_VALUE_CONFLICT","页面已有的个人资料与所选版本冲突。请在 Chrome 核对。"},
                {"OPTION_UNAVAILABLE","页面没有与资料匹配的唯一选项。"},
                {"VALUE_VERIFICATION_FAILED","页面回读与资料不一致。请在 Chrome 核对草稿。"},
                {"SESSION_FAILED","无法打开页面或 Chrome 会话。请检查链接、网络以及是否已有本软件的会话。"}
            };
            string code=Convert.ToString(data["code"]), explanation;
            state.Text="填写已暂停。"+(explanations.TryGetValue(code,out explanation)?explanation:"请在 Chrome 中核对控件，然后继续。")+" ("+code+")";
        }
    }
}
