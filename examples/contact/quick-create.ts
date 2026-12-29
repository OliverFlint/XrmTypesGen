function onQuickCreateFirstNameChange(context: Xrm.Events.EventContext) {
  const form = context.getFormContext() as Xrm.Ext.Forms.contact.quickcreate.ContactQuickCreate.Form;
  const firstName = form.getAttribute('firstname');
  const value = firstName.getValue();

  if (value !== null && value !== value.trim()) firstName.setValue(value.trim());
}

function onQuickCreateLoad(context: Xrm.Events.EventContext) {
  const form = context.getFormContext() as Xrm.Ext.Forms.contact.quickcreate.ContactQuickCreate.Form;
  form.ui.tabs.get('tab_1').sections.get('tab_1_column_1_section_1').controls.get('firstname').setFocus();
}

function checkQuickCreateNames(form: Xrm.Ext.Forms.contact.quickcreate.ContactQuickCreate.Form) {
  const attribute = 'firstname' satisfies Xrm.Ext.Forms.contact.quickcreate.ContactQuickCreate.AttributeName;
  const tab = 'tab_1' satisfies Xrm.Ext.Forms.contact.quickcreate.ContactQuickCreate.TabName;
  const section = 'tab_1_column_1_section_1' satisfies Xrm.Ext.Forms.contact.quickcreate.ContactQuickCreate.SectionName<'tab_1'>;
  return { value: form.getAttribute(attribute).getValue(), tab, section };
}
