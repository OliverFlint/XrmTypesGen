function onQuickCreateFirstNameChange(context: Xrm.Events.EventContext) {
  const form = context.getFormContext() as Xrm.Ext.Forms.contact.quickcreate.ContactQuickCreate.Form;
  const firstName = form.getAttribute('firstname');
  const value = firstName.getValue();

  if (value !== null && value !== value.trim()) firstName.setValue(value.trim());
}
