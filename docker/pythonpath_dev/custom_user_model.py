from flask_appbuilder.security.sqla.models import User, Role
from sqlalchemy import Column, String, Integer
from sqlalchemy.orm import relationship

from flask_appbuilder.security.views import UserDBModelView, RoleModelView
from flask_appbuilder.security.sqla.manager import SecurityManager
from flask_appbuilder.fieldwidgets import BS3PasswordFieldWidget
from wtforms import PasswordField, validators

from superset.security.manager import SupersetSecurityManager


def _password_confirm_check(form, field):
    """Cross-field validator: new_password must match confirm_password."""
    if field.data:
        confirm = getattr(form, 'confirm_password', None)
        if confirm and field.data != confirm.data:
            raise validators.ValidationError('New password and confirm password do not match.')

# Extend the role model first
class CustomRole(Role):
    __tablename__ = 'ab_role'  # Inherit from existing table
    __table_args__ = {'extend_existing': True}
    
    cmis_role_id = Column(Integer, nullable=True)

# Extend the user model
class CustomUser(User):
    __tablename__ = 'ab_user'  # Inherit from existing table
    __table_args__ = {'extend_existing': True}

    cmis_id = Column(Integer, nullable=True)
    attendance_id = Column(Integer, nullable=True)
    ticket_id = Column(Integer, nullable=True)
    ichat_id = Column(Integer, nullable=True)
    mobilizer_id = Column(Integer, nullable=True)
    mentoring_id = Column(Integer, nullable=True)
    quiz_id = Column(Integer, nullable=True)
    cmis_user_id = Column(String(255), nullable=True)
    cmis_member_id = Column(Integer, nullable=True)
    attendance_username = Column(String(255), nullable=True)
    mobilizer_user_id = Column(String(255), nullable=True)
    mentoring_user_id = Column(String(255), nullable=True)

# Extend the user view to include your new field
class CustomUserDBModelView(UserDBModelView):
    fields_array = ['first_name', 'last_name', 'username', 'email', 'password', 'active',
                   'roles', 'cmis_id', 'attendance_id', 'ticket_id', 'ichat_id',
                   'mobilizer_id', 'mentoring_id', 'quiz_id', 'cmis_user_id',
                   'cmis_member_id', 'attendance_username', 'mobilizer_user_id', 'mentoring_user_id']

    add_columns = fields_array
    edit_columns = [field for field in fields_array if field != 'password'] + ['new_password', 'confirm_password']
    show_columns = [field for field in fields_array if field != 'password']
    list_columns = ['username', 'email', 'first_name', 'last_name', 'active', 'cmis_id']

    edit_form_extra_fields = {
        'new_password': PasswordField(
            'New Password',
            description='Leave blank to keep current password. Minimum 6 characters.',
            widget=BS3PasswordFieldWidget(),
            validators=[
                validators.Optional(),
                validators.Length(min=6, message='Password must be at least 6 characters.'),
                _password_confirm_check,
            ],
        ),
        'confirm_password': PasswordField(
            'Confirm New Password',
            widget=BS3PasswordFieldWidget(),
            validators=[validators.Optional()],
        ),
    }

    def pre_update(self, item):
        from flask import request
        from werkzeug.security import generate_password_hash
        new_password = request.form.get('new_password', '').strip()
        if new_password:
            item.password = generate_password_hash(new_password)

# Custom Role view to manage cmis_role_id - THIS PROVIDES THE UI EXTENSION
class CustomRoleModelView(RoleModelView):
    # Add CMIS Role ID to the existing default columns
    add_columns = RoleModelView.add_columns + ['cmis_role_id']
    edit_columns = RoleModelView.edit_columns + ['cmis_role_id']
    show_columns = RoleModelView.show_columns + ['cmis_role_id']
    list_columns = ['name', 'cmis_role_id']
    
    # Field labels
    label_columns = {
        'cmis_role_id': 'CMIS Role ID',
    }
    
    # Field descriptions
    description_columns = {
        'cmis_role_id': 'Enter the CMIS system role identifier',
    }
    
    # Completely override the related_views property
    @property
    def related_views(self):
        return []
    
    @related_views.setter
    def related_views(self, value):
        pass  # Ignore any attempts to set related_views

# Tell Superset to use your custom model and view
class CustomSecurityManager(SupersetSecurityManager):
    user_model = CustomUser
    role_model = CustomRole
    userdbmodelview = CustomUserDBModelView
    rolemodelview = CustomRoleModelView
