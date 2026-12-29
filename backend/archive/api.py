from datetime import timedelta

import hashlib
import hmac
import os
import uuid

import requests
from django.conf import settings
from django.contrib.auth import authenticate, login, logout
from django.contrib.auth.models import User
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.core.signing import BadSignature, TimestampSigner
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from .models import (
    AcademicResource, AcademicSession, AuditLog, Course, CourseOffering,
    Department, Faculty, PaymentTransaction, PaymentWebhookEvent,
    StudentProfile, Subscription, SubscriptionPlan,
    PlatformSettings,
)


def is_admin(user):
    return user.is_superuser or getattr(getattr(user, "student_profile", None), "role", None) == "administrator"


def audit(request, action, entity_type, entity_id="", details=None):
    AuditLog.objects.create(
        actor=request.user if request.user.is_authenticated else None,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id),
        details=details or {},
        ip_address=request.META.get("REMOTE_ADDR"),
    )


@api_view(["GET"])
@permission_classes([AllowAny])
def public_data(request):
    profile = getattr(request.user, "student_profile", None)
    if not request.user.is_authenticated:
        # Signup needs the faculty and department choices, but not course or PDF data.
        faculties_query = Faculty.objects.filter(status="active")
        departments_query = Department.objects.filter(status="active")
        courses_query = Course.objects.none()
    elif not is_admin(request.user):
        if (
            not profile
            or profile.status != "active"
            or not profile.faculty_id
            or not profile.department_id
        ):
            return Response(
                {"error": "An active faculty and department assignment is required to view course materials."},
                status=403,
            )
        faculties_query = Faculty.objects.filter(id=profile.faculty_id, status="active")
        departments_query = Department.objects.filter(
            id=profile.department_id,
            faculty_id=profile.faculty_id,
            status="active",
        )
        courses_query = Course.objects.filter(
            status="active",
            faculty_id=profile.faculty_id,
            department_id=profile.department_id,
        )
    else:
        faculties_query = Faculty.objects.filter(status="active")
        departments_query = Department.objects.filter(status="active")
        courses_query = Course.objects.filter(status="active")

    faculties = [{"id": str(x.id), "name": x.name, "description": x.description, "status": x.status,
                  "createdAt": x.created_at.isoformat(), "updatedAt": x.updated_at.isoformat()} for x in faculties_query]
    departments = [{"id": str(x.id), "facultyId": str(x.faculty_id), "name": x.name,
                    "abbreviation": x.abbreviation, "description": x.description, "status": x.status,
                    "createdAt": x.created_at.isoformat(), "updatedAt": x.updated_at.isoformat()} for x in departments_query]
    sessions = [{"id": str(x.id), "name": x.name, "status": x.status,
                 "createdAt": x.created_at.isoformat(), "updatedAt": x.updated_at.isoformat()} for x in AcademicSession.objects.filter(status="active")]
    courses = [{"id": str(x.id), "code": x.code, "title": x.title, "facultyId": str(x.faculty_id),
                "departmentId": str(x.department_id), "description": x.description, "status": x.status,
                                "createdAt": x.created_at.isoformat(), "updatedAt": x.updated_at.isoformat()} for x in courses_query]
    offerings = [{"id": str(x.id), "courseId": str(x.course_id), "academicSessionId": str(x.academic_session_id),
                  "level": x.level, "semester": x.semester, "creditUnits": x.credit_units,
                  "publicationStatus": x.publication_status,
                                    "createdAt": x.created_at.isoformat(), "updatedAt": x.updated_at.isoformat()}
                                 for x in CourseOffering.objects.filter(publication_status="published", course__in=courses_query)]
    offering_ids = [x["id"] for x in offerings]
    resources = [{"id": str(x.id), "offeringId": str(x.offering_id), "title": x.title,
                  "category": x.category, "description": x.description, "publicationYear": x.publication_year,
                  "filePath": "", "fileName": x.file_name, "fileSize": x.file_size, "fileFormat": "PDF",
                  "publicationStatus": x.publication_status, "verificationStatus": x.verification_status,
                  "uploadedAt": x.created_at.isoformat(), "updatedAt": x.updated_at.isoformat()}
                 for x in AcademicResource.objects.filter(publication_status="published", verification_status="verified", offering_id__in=offering_ids)]
    return Response({"faculties": faculties, "departments": departments, "sessions": sessions,
                     "courses": courses, "offerings": offerings, "resources": resources,
                     "settings": _settings_payload()})


@api_view(["GET"])
@permission_classes([AllowAny])
def csrf(request):
    from django.middleware.csrf import get_token
    return Response({"csrfToken": get_token(request)})


@api_view(["GET"])
@permission_classes([AllowAny])
def health(request):
    return Response({"status": "ok"})


@api_view(["POST"])
@permission_classes([AllowAny])
def register(request):
    data = request.data
    email = str(data.get("email", "")).strip().lower()
    password = str(data.get("password", ""))
    full_name = str(data.get("fullName", "")).strip()
    faculty_id = data.get("facultyId")
    department_id = data.get("departmentId")
    level = str(data.get("academicLevel", "")).strip()
    if not all([email, password, full_name, faculty_id, department_id]):
        return Response({"error": "Name, email, password, faculty, and department are required."}, status=400)
    try:
        validate_email(email)
    except ValidationError:
        return Response({"error": "Enter a valid email address."}, status=400)
    if User.objects.filter(email__iexact=email).exists():
        return Response({"error": "An account with this email already exists."}, status=400)
    user = User(username=email, email=email, first_name=full_name)
    try:
        validate_password(password, user=user)
    except ValidationError as error:
        return Response({"error": " ".join(error.messages)}, status=400)
    faculty = Faculty.objects.filter(id=faculty_id, status="active").first()
    department = Department.objects.filter(id=department_id, faculty=faculty, status="active").first()
    if not faculty or not department:
        return Response({"error": "Select a valid faculty and department."}, status=400)
    user = User.objects.create_user(username=email, email=email, password=password, first_name=full_name)
    profile = StudentProfile.objects.create(user=user, full_name=full_name, faculty=faculty,
                                            department=department, academic_level=level)
    signer = TimestampSigner(salt="email-verification")
    token = signer.sign(str(profile.id))
    audit(request, "student.register", "student_profile", profile.id, {"email": email})
    return Response({"message": "Registration successful. Verify your email before protected access.",
                     "verificationRequired": True, "verificationToken": token, "user": {"id": str(user.id), "email": user.email}})


@api_view(["POST"])
@permission_classes([AllowAny])
def login_view(request):
    email = str(request.data.get("email", "")).strip().lower()
    password = str(request.data.get("password", ""))
    account = User.objects.filter(email__iexact=email).first()
    username = account.username if account else email
    user = authenticate(request, username=username, password=password)
    if not user:
        return Response({"error": "Invalid email or password."}, status=401)
    profile = getattr(user, "student_profile", None)
    if profile and profile.status == "suspended":
        return Response({"error": "This account has been suspended."}, status=403)
    login(request, user)
    audit(request, "auth.login", "user", user.id)
    return Response({"message": "Logged in successfully."})


@api_view(["POST"])
@permission_classes([AllowAny])
def verify_email(request):
    token = str(request.data.get("token", ""))
    try:
        profile_id = TimestampSigner(salt="email-verification").unsign(token, max_age=60 * 60 * 24)
    except BadSignature:
        return Response({"error": "Invalid or expired verification link."}, status=400)
    profile = StudentProfile.objects.filter(id=profile_id).first()
    if not profile:
        return Response({"error": "Verification record not found."}, status=404)
    profile.email_verified = True
    profile.save(update_fields=["email_verified", "updated_at"])
    audit(request, "student.verify_email", "student_profile", profile.id)
    return Response({"message": "Email verified successfully."})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def logout_view(request):
    audit(request, "auth.logout", "user", request.user.id)
    logout(request)
    return Response({"message": "Logged out."})


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def current_user(request):
    profile = getattr(request.user, "student_profile", None)
    active = Subscription.objects.filter(owner=request.user, status="active", expires_at__gt=timezone.now()).first()
    return Response({
        "id": str(request.user.id), "email": request.user.email,
        "isStaff": request.user.is_staff or is_admin(request.user),
        "profile": None if not profile else {
            "fullName": profile.full_name, "role": profile.role, "status": profile.status,
            "emailVerified": profile.email_verified,
            "facultyId": str(profile.faculty_id) if profile.faculty_id else None,
            "departmentId": str(profile.department_id) if profile.department_id else None,
            "academicLevel": profile.academic_level,
        },
        "subscription": None if not active else {"id": str(active.id), "status": active.status,
                                                   "scope": active.scope_snapshot,
                                                   "expiresAt": active.expires_at.isoformat()},
    })


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def plans(request):
    profile = getattr(request.user, "student_profile", None)
    if not is_admin(request.user) and (
        not profile or profile.status != "active" or not profile.department_id or not profile.faculty_id
    ):
        return Response({"error": "An active faculty and department assignment is required to subscribe."}, status=403)

    if is_admin(request.user):
        items = SubscriptionPlan.objects.filter(is_published=True).order_by("price")
    else:
        department = profile.department
        plan, _ = SubscriptionPlan.objects.get_or_create(
            category="student_monthly_department",
            scope=SubscriptionPlan.Scope.DEPARTMENT,
            department=department,
            defaults={
                "name": f"{department.name} Monthly Access",
                "description": "One month (30 days) of verified PDF access for your assigned department.",
                "price": "1000.00",
                "currency": "NGN",
                "duration_days": 30,
                "faculty": department.faculty,
                "is_published": True,
            },
        )
        if not plan.is_published:
            plan.is_published = True
            plan.save(update_fields=["is_published", "updated_at"])
        items = SubscriptionPlan.objects.filter(id=plan.id)
    return Response({"plans": [{"id": str(x.id), "name": x.name, "category": x.category,
                               "description": x.description, "price": str(x.price), "currency": x.currency,
                               "durationDays": x.duration_days, "scope": x.scope,
                               "facultyId": str(x.faculty_id) if x.faculty_id else None,
                               "departmentId": str(x.department_id) if x.department_id else None}
                              for x in items]})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def checkout(request, plan_id):
    plan = SubscriptionPlan.objects.filter(id=plan_id, is_published=True).first()
    profile = getattr(request.user, "student_profile", None)
    if not plan:
        return Response({"error": "Subscription plan is not available."}, status=404)
    if not is_admin(request.user) and (
        not profile
        or profile.status != "active"
        or not profile.department_id
        or not profile.faculty_id
        or plan.category != "student_monthly_department"
    ):
        return Response({"error": "An active student department assignment is required."}, status=403)
    if plan.scope == "faculty" and (not plan.faculty_id or plan.faculty_id != getattr(profile, "faculty_id", None)):
        return Response({"error": "This plan is not valid for your faculty."}, status=400)
    if plan.scope == "department" and (not plan.department_id or plan.department_id != getattr(profile, "department_id", None)):
        return Response({"error": "This plan is not valid for your department."}, status=400)
    if not is_admin(request.user) and (
        plan.price != 1000 or plan.currency != "NGN" or plan.duration_days != 30
    ):
        return Response({"error": "The student monthly plan is misconfigured. Contact the administrator."}, status=503)
    secret = os.getenv("PAYSTACK_SECRET_KEY", "")
    if not secret:
        return Response({"error": "Payment provider is not configured. Subscription purchases are disabled."}, status=503)
    reference = f"NSUK-{uuid.uuid4().hex.upper()}"
    with transaction.atomic():
        subscription = Subscription.objects.create(owner=request.user, plan=plan, status="pending", scope_snapshot=plan.scope,
                                                   faculty_snapshot=plan.faculty,
                                                   department_snapshot=plan.department,
                                                   price_snapshot=plan.price,
                                                   currency_snapshot=plan.currency,
                                                   payment_reference=reference)
        payment = PaymentTransaction.objects.create(owner=request.user, subscription=subscription,
                                                     reference=reference, amount=plan.price,
                                                     currency=plan.currency)
    callback_url = os.getenv("PAYSTACK_CALLBACK_URL", "")
    requested_callback = str(request.data.get("callbackUrl", ""))
    request_origin = request.headers.get("Origin", "").rstrip("/")
    if requested_callback and request_origin and requested_callback.startswith(f"{request_origin}/"):
        callback_url = requested_callback
    payload = {"email": request.user.email, "amount": str(int(plan.price * 100)),
               "currency": plan.currency, "reference": reference,
               "callback_url": callback_url}
    response = requests.post("https://api.paystack.co/transaction/initialize", json=payload,
                             headers={"Authorization": f"Bearer {secret}", "Content-Type": "application/json"}, timeout=20)
    if not response.ok:
        with transaction.atomic():
            subscription.status = "failed"
            subscription.save(update_fields=["status", "updated_at"])
            payment.status = "failed"
            payment.save(update_fields=["status", "updated_at"])
        return Response({"error": "Could not initialize payment with the provider."}, status=502)
    body = response.json()
    audit(request, "payment.checkout_initialized", "subscription", subscription.id,
          {"reference": reference, "amount": str(plan.price)})
    return Response({"authorizationUrl": body["data"]["authorization_url"], "reference": reference})


@api_view(["POST"])
@permission_classes([AllowAny])
def paystack_webhook(request):
    secret = os.getenv("PAYSTACK_SECRET_KEY", "")
    signature = request.headers.get("x-paystack-signature", "")
    raw = request.body
    if not secret or not hmac.compare_digest(signature, hmac.new(secret.encode(), raw, hashlib.sha512).hexdigest()):
        return Response({"error": "Invalid signature."}, status=401)
    payload = request.data
    event = str(payload.get("event", "unknown"))
    data = payload.get("data", {})
    reference = str(data.get("reference", ""))
    event_id = f"{event}:{reference}:{data.get('id', '')}"
    event_record, created = PaymentWebhookEvent.objects.get_or_create(provider="paystack", event_id=event_id,
                                                                     defaults={"reference": reference, "payload": payload})
    if not created and event_record.processed:
        return Response({"status": "already_processed"})
    with transaction.atomic():
        payment = PaymentTransaction.objects.select_for_update().filter(reference=reference).select_related("subscription").first()
        if not payment:
            event_record.processed = True
            event_record.save(update_fields=["processed"])
            return Response({"error": "Unknown payment reference."}, status=404)
        verify_url = f"https://api.paystack.co/transaction/verify/{reference}"
        verify = requests.get(verify_url, headers={"Authorization": f"Bearer {secret}"}, timeout=20)
        if not verify.ok:
            return Response({"error": "Could not verify transaction."}, status=502)
        verified = verify.json().get("data", {})
        amount_ok = int(verified.get("amount", -1)) == int(payment.amount * 100)
        currency_ok = verified.get("currency") == payment.currency
        if event == "charge.success" and verified.get("status") == "success" and amount_ok and currency_ok:
            subscription = payment.subscription
            if subscription.status != "active":
                started = timezone.now()
                subscription.status = "active"
                subscription.started_at = started
                subscription.expires_at = max(subscription.expires_at or started,
                                              started) + timedelta(days=subscription.plan.duration_days)
                subscription.save(update_fields=["status", "started_at", "expires_at", "updated_at"])
                payment.status = "successful"
                payment.provider_payload = verified
                payment.save(update_fields=["status", "provider_payload", "updated_at"])
        elif event in ("charge.failed", "payment.failed"):
            payment.status = "failed"
            payment.subscription.status = "failed"
            payment.subscription.save(update_fields=["status", "updated_at"])
            payment.save(update_fields=["status", "updated_at"])
        elif event == "refund.processed":
            payment.status = "refunded"
            payment.save(update_fields=["status", "updated_at"])
            payment.subscription.status = "revoked"
            payment.subscription.save(update_fields=["status", "updated_at"])
        event_record.processed = True
        event_record.save(update_fields=["processed"])
    return Response({"status": "processed"})


@api_view(["POST"])
@permission_classes([AllowAny])
def verify_payment(request):
    reference = str(request.data.get("reference", ""))
    payment = PaymentTransaction.objects.select_related("subscription", "subscription__plan").filter(reference=reference).first()
    if not request.user.is_authenticated or not payment or payment.owner_id != request.user.id:
        return Response({"error": "Payment not found."}, status=404)
    secret = os.getenv("PAYSTACK_SECRET_KEY", "")
    if not secret:
        return Response({"error": "Payment provider is not configured."}, status=503)
    verify = requests.get(f"https://api.paystack.co/transaction/verify/{reference}",
                          headers={"Authorization": f"Bearer {secret}"}, timeout=20)
    if not verify.ok:
        return Response({"error": "Could not verify payment."}, status=502)
    data = verify.json().get("data", {})
    if data.get("status") == "success" and int(data.get("amount", -1)) == int(payment.amount * 100) and data.get("currency") == payment.currency:
        with transaction.atomic():
            subscription = payment.subscription
            if subscription.status != "active":
                started = timezone.now()
                subscription.status = "active"
                subscription.started_at = started
                subscription.expires_at = started + timedelta(days=subscription.plan.duration_days)
                subscription.save(update_fields=["status", "started_at", "expires_at", "updated_at"])
            payment.status = "successful"
            payment.provider_payload = data
            payment.save(update_fields=["status", "provider_payload", "updated_at"])
        return Response({"status": "active", "expiresAt": subscription.expires_at.isoformat()})
    return Response({"status": "failed"}, status=402)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def subscription_status(request):
    subscriptions = Subscription.objects.filter(owner=request.user).select_related("plan").order_by("-created_at")
    now = timezone.now()
    for subscription in subscriptions:
        if subscription.status == "active" and subscription.expires_at and subscription.expires_at <= now:
            subscription.status = "expired"
            subscription.save(update_fields=["status", "updated_at"])
    active = subscriptions.filter(status="active", expires_at__gt=now).order_by("-expires_at").first()
    return Response({"active": None if not active else {"id": str(active.id), "plan": active.plan.name,
                                                          "expiresAt": active.expires_at.isoformat()},
                     "subscriptions": [{"id": str(x.id), "plan": x.plan.name, "status": x.status,
                                       "scope": x.scope_snapshot, "startedAt": x.started_at.isoformat() if x.started_at else None,
                                       "expiresAt": x.expires_at.isoformat() if x.expires_at else None}
                                      for x in subscriptions]})


def has_subscription_for_course(user, course):
    if is_admin(user):
        return True
    now = timezone.now()
    active_subscriptions = Subscription.objects.filter(
        owner=user,
        status="active",
        expires_at__gt=now,
    )
    return active_subscriptions.filter(
        scope_snapshot="institution",
    ).exists() or active_subscriptions.filter(
        scope_snapshot="faculty",
        faculty_snapshot_id=course.faculty_id,
    ).exists() or active_subscriptions.filter(
        scope_snapshot="department",
        department_snapshot_id=course.department_id,
    ).exists()


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def protected_resource(request, resource_id):
    resource = AcademicResource.objects.select_related("offering__course", "offering__course__faculty", "offering__course__department").filter(id=resource_id).first()
    if not resource:
        return Response({"error": "Resource not found."}, status=404)
    if resource.publication_status != "published" or resource.verification_status != "verified":
        return Response({"error": "This resource has not been approved."}, status=403)
    profile = getattr(request.user, "student_profile", None)
    course = resource.offering.course
    if not is_admin(request.user):
        if (
            not profile
            or profile.status != "active"
            or not profile.faculty_id
            or not profile.department_id
            or course.faculty_id != profile.faculty_id
            or course.department_id != profile.department_id
        ):
            return Response({"error": "This PDF is outside your assigned department."}, status=403)
        if not has_subscription_for_course(request.user, course):
            return Response({"error": "Pay the N1,000 monthly subscription to view or download PDFs."}, status=403)
    url = resource.file.url
    if hasattr(resource.file, "generate_presigned_url"):
        url = resource.file.generate_presigned_url()
    elif hasattr(resource.file, "url"):
        url = resource.file.url
    audit(request, "resource.download_authorized", "academic_resource", resource.id,
          {"fileName": resource.file_name})
    return Response({"url": url, "expiresIn": 300})


def _settings_payload():
    settings_row, _ = PlatformSettings.objects.get_or_create(singleton=True)
    return {
        "siteName": settings_row.site_name,
        "contactEmail": settings_row.contact_email,
        "contactPhone": settings_row.contact_phone,
        "address": settings_row.address,
        "privacyText": settings_row.privacy_text,
        "copyrightText": settings_row.copyright_text,
        "levels": settings_row.levels or ["100", "200", "300", "400", "500"],
        "semesters": settings_row.semesters or ["First semester", "Second semester"],
        "maxFileSizeMb": settings_row.max_file_size_mb,
    }


def _faculty_payload(x):
    return {"id": str(x.id), "name": x.name, "description": x.description,
            "status": "archived" if x.status != "active" else "active",
            "createdAt": x.created_at.isoformat(), "updatedAt": x.updated_at.isoformat()}


def _department_payload(x):
    return {"id": str(x.id), "facultyId": str(x.faculty_id), "name": x.name,
            "abbreviation": x.abbreviation, "description": x.description,
            "status": "archived" if x.status != "active" else "active",
            "createdAt": x.created_at.isoformat(), "updatedAt": x.updated_at.isoformat()}


def _session_payload(x):
    return {"id": str(x.id), "name": x.name,
            "status": "archived" if x.status != "active" else "active",
            "createdAt": x.created_at.isoformat(), "updatedAt": x.updated_at.isoformat()}


def _course_payload(x):
    return {"id": str(x.id), "code": x.code, "title": x.title,
            "facultyId": str(x.faculty_id), "departmentId": str(x.department_id),
            "description": x.description,
            "status": "archived" if x.status != "active" else "active",
            "createdAt": x.created_at.isoformat(), "updatedAt": x.updated_at.isoformat()}


def _offering_payload(x):
    return {"id": str(x.id), "courseId": str(x.course_id),
            "academicSessionId": str(x.academic_session_id), "level": x.level,
            "semester": x.semester, "creditUnits": x.credit_units,
            "publicationStatus": x.publication_status,
            "createdAt": x.created_at.isoformat(), "updatedAt": x.updated_at.isoformat()}


def _resource_payload(x):
    return {"id": str(x.id), "offeringId": str(x.offering_id), "title": x.title,
            "category": x.category, "description": x.description,
            "publicationYear": x.publication_year, "filePath": "", "fileName": x.file_name,
            "fileSize": x.file_size, "fileFormat": "PDF",
            "publicationStatus": x.publication_status,
            "verificationStatus": x.verification_status,
            "uploadedAt": x.created_at.isoformat(), "updatedAt": x.updated_at.isoformat()}


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def admin_data(request):
    if not is_admin(request.user):
        return Response({"error": "Administrator access required."}, status=403)
    return Response({
        "faculties": [_faculty_payload(x) for x in Faculty.objects.all().order_by("name")],
        "departments": [_department_payload(x) for x in Department.objects.select_related("faculty").all().order_by("name")],
        "sessions": [_session_payload(x) for x in AcademicSession.objects.all().order_by("name")],
        "courses": [_course_payload(x) for x in Course.objects.select_related("faculty", "department").all().order_by("code")],
        "offerings": [_offering_payload(x) for x in CourseOffering.objects.all().order_by("created_at")],
        "resources": [_resource_payload(x) for x in AcademicResource.objects.all().order_by("-created_at")],
        "settings": _settings_payload(),
    })


def _uuid_or_none(value):
    return value or None


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def save_entity(request, entity):
    if not is_admin(request.user):
        return Response({"error": "Administrator access required."}, status=403)
    data = request.data
    entity_id = data.get("id")
    try:
        if entity == "faculties":
            obj = Faculty.objects.filter(id=entity_id).first() if entity_id else Faculty()
            obj.name = data.get("name", "").strip()
            obj.description = data.get("description", "")
            obj.status = data.get("status", "active")
            obj.save()
            return Response(_faculty_payload(obj))
        if entity == "departments":
            obj = Department.objects.filter(id=entity_id).first() if entity_id else Department()
            obj.faculty_id = data.get("facultyId")
            obj.name = data.get("name", "").strip()
            obj.abbreviation = data.get("abbreviation", "")
            obj.description = data.get("description", data.get("programmeInfo", ""))
            obj.status = data.get("status", "active")
            obj.save()
            return Response(_department_payload(obj))
        if entity == "sessions":
            obj = AcademicSession.objects.filter(id=entity_id).first() if entity_id else AcademicSession()
            obj.name = data.get("name", "").strip()
            obj.status = data.get("status", "active")
            obj.save()
            return Response(_session_payload(obj))
        if entity == "courses":
            obj = Course.objects.filter(id=entity_id).first() if entity_id else Course()
            obj.code = data.get("code", "").strip()
            obj.title = data.get("title", "").strip()
            obj.faculty_id = data.get("facultyId")
            obj.department_id = data.get("departmentId")
            obj.description = data.get("description", "")
            obj.status = data.get("status", "active")
            obj.save()
            return Response(_course_payload(obj))
        if entity == "resources":
            obj = AcademicResource.objects.filter(id=entity_id).first()
            if not obj:
                return Response({"error": "Resource not found."}, status=404)
            obj.title = data.get("title", obj.title)
            obj.category = data.get("category", obj.category)
            obj.description = data.get("description", obj.description)
            obj.publication_year = data.get("publicationYear") or obj.publication_year
            obj.publication_status = data.get("publicationStatus", obj.publication_status)
            obj.verification_status = data.get("verificationStatus", obj.verification_status)
            obj.save()
            audit(request, "resource.update", "academic_resource", obj.id)
            return Response(_resource_payload(obj))
        if entity == "settings":
            obj, _ = PlatformSettings.objects.get_or_create(singleton=True)
            obj.site_name = data.get("siteName", obj.site_name)
            obj.contact_email = data.get("contactEmail", obj.contact_email)
            obj.contact_phone = data.get("contactPhone", obj.contact_phone)
            obj.address = data.get("address", obj.address)
            obj.privacy_text = data.get("privacyText", obj.privacy_text)
            obj.copyright_text = data.get("copyrightText", obj.copyright_text)
            obj.levels = data.get("levels", obj.levels)
            obj.semesters = data.get("semesters", obj.semesters)
            obj.max_file_size_mb = int(data.get("maxFileSizeMb", obj.max_file_size_mb))
            obj.save()
            audit(request, "settings.update", "platform_settings", obj.id)
            return Response(_settings_payload())
    except Exception as exc:
        return Response({"error": str(exc)}, status=400)
    return Response({"error": "Unknown entity."}, status=400)


@api_view(["POST", "DELETE"])
@permission_classes([IsAuthenticated])
def remove_entity(request, entity, entity_id):
    if not is_admin(request.user):
        return Response({"error": "Administrator access required."}, status=403)
    models_by_name = {"faculties": Faculty, "departments": Department, "sessions": AcademicSession,
                      "courses": Course, "resources": AcademicResource}
    model = models_by_name.get(entity)
    if not model:
        return Response({"error": "Unknown entity."}, status=400)
    obj = model.objects.filter(id=entity_id).first()
    if not obj:
        return Response({"error": "Record not found."}, status=404)
    action = request.data.get("action") if hasattr(request, "data") else None
    if action == "archive" or request.method == "POST":
        for field in ("status", "publication_status"):
            if hasattr(obj, field):
                setattr(obj, field, "archived")
                obj.save(update_fields=[field, "updated_at"] if hasattr(obj, "updated_at") else [field])
                break
        else:
            obj.delete()
    else:
        obj.delete()
    audit(request, f"{entity}.remove", entity, entity_id)
    return Response({"message": "Removed successfully."})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def save_course_offering(request):
    if not is_admin(request.user):
        return Response({"error": "Administrator access required."}, status=403)
    course_data = request.data.get("course")
    offering_data = request.data.get("offering")
    if not course_data or not offering_data:
        return Response({"error": "Course and offering data are required."}, status=400)
    try:
        course_id = course_data.get("id")
        course = Course.objects.filter(id=course_id).first() if course_id else Course()
        course.code = str(course_data.get("code", "")).strip()
        course.title = str(course_data.get("title", "")).strip()
        course.faculty_id = course_data.get("facultyId")
        course.department_id = course_data.get("departmentId")
        course.description = course_data.get("description", "")
        course.status = course_data.get("status", "active")
        course.save()
        offering_id = offering_data.get("id")
        offering = CourseOffering.objects.filter(id=offering_id).first() if offering_id else CourseOffering()
        offering.course = course
        offering.academic_session_id = offering_data.get("academicSessionId")
        offering.level = offering_data.get("level", "")
        offering.semester = offering_data.get("semester", "")
        offering.credit_units = offering_data.get("creditUnits") or None
        offering.publication_status = offering_data.get("publicationStatus", "draft")
        offering.save()
        audit(request, "course_offering.save", "course_offering", offering.id)
        return Response({"course": _course_payload(course), "offering": _offering_payload(offering)})
    except Exception as exc:
        return Response({"error": str(exc)}, status=400)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def upload_resource(request):
    if not is_admin(request.user):
        return Response({"error": "Administrator access required."}, status=403)
    file = request.FILES.get("file")
    offering_id = request.data.get("offeringId")
    if not file or not offering_id:
        return Response({"error": "A PDF file and offering are required."}, status=400)
    if not file.name.lower().endswith(".pdf"):
        return Response({"error": "Only PDF files are accepted."}, status=400)
    offering = CourseOffering.objects.filter(id=offering_id).first()
    if not offering:
        return Response({"error": "Offering not found."}, status=404)
    resource_id = request.data.get("resourceId")
    resource = AcademicResource.objects.filter(id=resource_id).first() if resource_id else AcademicResource()
    resource.offering = offering
    resource.title = request.data.get("title", resource.title or file.name)
    resource.category = request.data.get("category", resource.category or "other")
    resource.description = request.data.get("description", resource.description)
    resource.publication_year = int(request.data.get("publicationYear") or 0) or None
    resource.publication_status = request.data.get("publicationStatus", resource.publication_status or "draft")
    resource.verification_status = request.data.get("verificationStatus", resource.verification_status or "unverified")
    resource.uploaded_by = request.user
    resource.file = file
    resource.file_name = file.name
    resource.file_size = file.size
    resource.save()
    audit(request, "resource.upload" if not resource_id else "resource.update", "academic_resource", resource.id,
          {"fileName": file.name})
    return Response(_resource_payload(resource))


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def import_courses(request):
    if not is_admin(request.user):
        return Response({"error": "Administrator access required."}, status=403)
    results = []
    for index, row in enumerate(request.data.get("rows", []), start=2):
        try:
            faculty, _ = Faculty.objects.get_or_create(name=str(row.get("faculty", "")).strip(), defaults={"status": "active"})
            department, _ = Department.objects.get_or_create(faculty=faculty,
                name=str(row.get("department", "")).strip(), defaults={"status": "active"})
            session, _ = AcademicSession.objects.get_or_create(name=str(row.get("academic_session", "")).strip(), defaults={"status": "active"})
            course, _ = Course.objects.get_or_create(department=department, code=str(row.get("course_code", "")).strip(),
                defaults={"title": row.get("course_title", ""), "faculty": faculty, "status": "active"})
            course.title = row.get("course_title", course.title)
            course.faculty = faculty
            course.description = row.get("description", "")
            course.status = "active" if row.get("course_status", "") != "archived" else "archived"
            course.save()
            offering, _ = CourseOffering.objects.get_or_create(course=course, academic_session=session,
                level=row.get("level", ""), semester=row.get("semester", ""),
                defaults={"publication_status": row.get("publication_status", "draft")})
            offering.credit_units = int(row.get("credit_units") or 0) or None
            offering.publication_status = row.get("publication_status", offering.publication_status)
            offering.save()
            results.append({"row": index, "success": True})
        except Exception as exc:
            results.append({"row": index, "success": False, "error": str(exc)})
    return Response({"results": results})


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def signed_resource(request, resource_id):
    resource = AcademicResource.objects.select_related("offering__course").filter(id=resource_id).first()
    if not resource:
        return Response({"error": "Resource not found."}, status=404)
    if not is_admin(request.user):
        profile = getattr(request.user, "student_profile", None)
        course = resource.offering.course
        if (
            not profile
            or profile.status != "active"
            or not profile.faculty_id
            or not profile.department_id
            or course.faculty_id != profile.faculty_id
            or course.department_id != profile.department_id
        ):
            return Response({"error": "This PDF is outside your assigned department."}, status=403)
        if resource.publication_status != "published" or resource.verification_status != "verified":
            return Response({"error": "This resource is not publicly available."}, status=403)
        if not has_subscription_for_course(request.user, resource.offering.course):
            return Response({"error": "Pay the N1,000 monthly subscription to view or download PDFs."}, status=403)
    try:
        url = resource.file.url
    except ValueError:
        return Response({"error": "The PDF file is unavailable."}, status=404)
    return Response({"url": url, "expiresIn": 300})
