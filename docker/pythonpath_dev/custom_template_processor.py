class CustomTemplateProcessor:
    def cmis_id(self):
        from flask_login import current_user
        return getattr(current_user, 'cmis_id', None)

    def attendance_id(self):
        from flask_login import current_user
        return getattr(current_user, 'attendance_id', None)

    def ticket_id(self):
        from flask_login import current_user
        return getattr(current_user, 'ticket_id', None)

    def ichat_id(self):
        from flask_login import current_user
        return getattr(current_user, 'ichat_id', None)

    def mobilizer_id(self):
        from flask_login import current_user
        return getattr(current_user, 'mobilizer_id', None)

    def mentoring_id(self):
        from flask_login import current_user
        return getattr(current_user, 'mentoring_id', None)

    def quiz_id(self):
        from flask_login import current_user
        return getattr(current_user, 'quiz_id', None)

    def cmis_user_id(self):
        from flask_login import current_user
        return getattr(current_user, 'cmis_user_id', None)

    def cmis_member_id(self):
        from flask_login import current_user
        return getattr(current_user, 'cmis_member_id', None)

    def attendance_username(self):
        from flask_login import current_user
        return getattr(current_user, 'attendance_username', None)

    def mobilizer_user_id(self):
        from flask_login import current_user
        return getattr(current_user, 'mobilizer_user_id', None)

    def mentoring_user_id(self):
        from flask_login import current_user
        return getattr(current_user, 'mentoring_user_id', None)

    def user_roles(self):
        """Returns comma-separated role names as string"""
        from flask_login import current_user
        if current_user and hasattr(current_user, 'roles') and current_user.roles:
            return ','.join([role.name for role in current_user.roles])
        return ''

    def has_role(self, role_name):
        """Check if current user has specific role"""
        from flask_login import current_user
        if current_user and hasattr(current_user, 'roles') and current_user.roles:
            return any(role.name == role_name for role in current_user.roles)
        return False

    def user_cmis_role_ids(self):
        """Returns list of cmis_role_id values from current user's roles using direct DB query"""
        from flask_login import current_user
        from superset import db
        from sqlalchemy import text
        
        if not current_user or not hasattr(current_user, 'roles') or not current_user.roles:
            return []
        
        # Get role names from current user
        role_names = [role.name for role in current_user.roles]
        
        if not role_names:
            return []
        
        try:
            # Query database directly for cmis_role_id values
            # Create placeholders for the IN clause
            placeholders = ','.join([':role' + str(i) for i in range(len(role_names))])
            query_text = f"""
                SELECT cmis_role_id 
                FROM ab_role 
                WHERE name IN ({placeholders}) 
                AND cmis_role_id IS NOT NULL
            """
            
            # Create parameter dict
            params = {f'role{i}': name for i, name in enumerate(role_names)}
            
            result = db.session.execute(text(query_text), params)
            cmis_ids = [row[0] for row in result.fetchall()]
            
            return cmis_ids
            
        except Exception as e:
            return []

    def current_user_cmis_role_ids(self):
        """Returns format suitable for IN clause"""
        cmis_ids = self.user_cmis_role_ids()
        if cmis_ids:
            return "(" + ",".join(map(str, cmis_ids)) + ")"
        return "()"