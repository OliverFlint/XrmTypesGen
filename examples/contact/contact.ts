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
  const summary = form.ui.tabs.get('SUMMARY_TAB');
  const details = form.ui.tabs.get('DETAILS_TAB');
  return {
    birthDate: form.data.attributes.get('birthdate').getValue(),
    parent: form.getAttribute('parentcustomerid').getValue()?.[0],
    numberOfChildren: summary.sections.get('description').controls.get('numberofchildren').getAttribute().getValue(),
    doNotEmail: form.ui.controls.get('donotemail').getAttribute().getValue(),
    formattedMobile: details.sections.get('description').controls.get('mobilephone1').getAttribute().getValue(),
    quickViewLoaded: form.getControl('sample_quickview')?.isLoaded(),
    webResourceUrl: form.getControl('WebResource_sample')?.getSrc(),
    iframeUrl: form.getControl('IFRAME_sample')?.getSrc(),
    customValue: form.getAttribute('sample_customvalue')?.getValue(),
    customControlType: form.getControl('sample_custom')?.getControlType(),
  };
}

function readRelatedControls(form: ContactForm) {
  const mobile = form.data.entity.attributes.get('mobilephone').controls.get('mobilephone1');
  const quickView = form.ui.quickForms.get('sample_quickview');
  return {
    mobile: mobile.getAttribute().getValue(),
    subgridTable: form.getControl('subgrid_Entitlement').getEntityName(),
    quickViewEmail: quickView.isLoaded() ? quickView.getControl('emailaddress1')?.getAttribute().getValue() : undefined,
  };
}

function readContactChoices(form: ContactForm) {
  const method = form.getControl('preferredcontactmethodcode');
  const interests = form.ui.controls.get('sample_interests');
  return {
    selectedMethod: method.getAttribute().getValue(),
    selectedInterests: interests.getAttribute().getValue(),
    visibleMethods: method.getOptions(),
    visibleInterests: interests.getOptions(),
  };
}

function setContactChoices(form: ContactForm) {
  form.getAttribute('preferredcontactmethodcode').setValue(2);
  form.getControl('sample_interests').getAttribute().setValue([100000000, 100000002]);
}

function limitParentCustomerToAccounts(form: ContactForm) {
  const parent = form.getControl('parentcustomerid');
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
