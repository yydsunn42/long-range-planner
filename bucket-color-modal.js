class LrpBucketColorModal extends obsidian.Modal {
  constructor(app, color, onSave) {
    super(app);
    this.selectedColor = /^#[0-9a-f]{6}$/i.test(color || '') ? color : LRP_PROJECT_COLORS[0];
    this.onSaveColor = onSave;
  }
  onOpen() {
    const container = this.contentEl;
    container.empty();
    container.createEl('h2', {text:'修改周分组标题颜色'});
    container.createEl('p', {text:'每周自动从项目色盘选色，也可以手动设置本周的标题颜色。'});
    const preview = container.createDiv('lrp-bucket-color-preview');
    preview.textContent = '标题颜色预览';
    const input = container.createEl('input', {attr:{type:'color','aria-label':'自定义标题颜色'}});
    input.value = this.selectedColor;
    const refresh = () => {
      preview.style.setProperty('--lrp-board-column-color',this.selectedColor);
    };
    input.oninput = () => {this.selectedColor=input.value;refresh();};
    const palette = container.createDiv('lrp-bucket-color-palette');
    for (const color of LRP_PROJECT_COLORS) {
      const label = '使用颜色 ' + color.toUpperCase();
      const button = palette.createEl('button', {attr:{type:'button',title:label,'aria-label':label}});
      button.style.backgroundColor=color;
      button.onclick=()=>{this.selectedColor=color;input.value=color;refresh();};
    }
    const actions=container.createDiv('lrp-bucket-color-actions');
    const save=actions.createEl('button',{text:'保存颜色',cls:'mod-cta'});
    const reset=actions.createEl('button',{text:'使用自动颜色'});
    const cancel=actions.createEl('button',{text:'取消'});
    const commit=async color=>{
      save.disabled=true;reset.disabled=true;
      try {await this.onSaveColor(color);this.close();}
      catch(error) {new obsidian.Notice('颜色保存失败，请重试。');console.error(error);}
      finally {save.disabled=false;reset.disabled=false;}
    };
    save.onclick=()=>commit(this.selectedColor);
    reset.onclick=()=>commit(undefined);
    cancel.onclick=()=>this.close();
    refresh();
  }
  onClose() {this.contentEl.empty();}
}
