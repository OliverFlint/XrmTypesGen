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

type ContactForm = Xrm.Ext.Forms.contact.main.Contact.Form;

function readContactDetails(form: ContactForm) {
  const details = form.ui.tabs.get('DETAILS_TAB');
  return {
    birthDate: form.data.attributes.get('birthdate').getValue(),
    parent: form.getAttribute('parentcustomerid').getValue()?.[0],
    doNotEmail: form.ui.controls.get('donotemail').getAttribute().getValue(),
    mobilePhone: details.sections.get('SUMMARY_TAB_section_7').controls.get('mobilephone').getAttribute().getValue(),
    owner: form.getControl('header_ownerid').getAttribute().getValue()?.[0],
  };
}

function readRelatedControls(form: ContactForm) {
  const mobile = form.data.entity.attributes.get('mobilephone');
  const quickView = form.ui.quickForms.get('contactquickform');
  return {
    mobile: mobile.getValue(),
    subgridTable: form.getControl('subgrid_Entitlement').getEntityName(),
    quickViewEmail: quickView?.isLoaded() ? quickView.getControl('emailaddress1')?.getAttribute().getValue() : undefined,
  };
}

function readContactChoices(form: ContactForm) {
  const method = form.ui.tabs.get('DETAILS_TAB').sections.get('CONTACT_PREFERENCES')
    .controls.get('preferredcontactmethodcode');
  return {
    selectedMethod: method.getAttribute().getValue(),
    visibleMethods: method.getOptions(),
  };
}

function setContactChoice(form: ContactForm) {
  form.getAttribute('preferredcontactmethodcode').setValue(2);
}

function limitParentCustomerToAccounts(form: ContactForm) {
  const parent = form.ui.tabs.get('SUMMARY_TAB').sections.get('CUSTOMER_DETAILS_TAB').controls.get('parentcustomerid');
  const entityTypes: ('account' | 'contact')[] = parent.getEntityTypes();
  if (entityTypes.includes('account')) parent.setEntityTypes(['account']);
}

function readControlCollections(form: ContactForm, runtimeName: string) {
  return {
    byName: form.getControl(runtimeName),
    byIndex: form.getControl(0),
    all: form.getControl(),
    tabs: form.ui.tabs.get(),
    visibleTabs: form.ui.tabs.get(tab => tab.getVisible()),
  };
}
