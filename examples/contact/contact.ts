function onContactLoad(context: Xrm.Events.EventContext) {
  const form = context.getFormContext() as Xrm.Ext.Forms.contact.main.Contact.Form;

  form.getControl('subgrid_Entitlement')?.refresh();
  form.ui.tabs
    .get('SUMMARY_TAB')
    .sections.get('CUSTOMER_DETAILS_TAB')
    .controls.get('parentcustomerid')
    ?.setDisabled(true);
}

function onMobilePhoneChange(context: Xrm.Events.EventContext) {
  const form = context.getFormContext() as Xrm.Ext.Forms.contact.main.Contact.Form;
  const mobilePhone = form.getAttribute('mobilephone');
  const value = mobilePhone.getValue();

  if (value !== null && value !== value.trim()) mobilePhone.setValue(value.trim());
}
